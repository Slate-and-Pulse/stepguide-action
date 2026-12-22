#!/usr/bin/env node
/**
 * Composite runner for `Slate-and-Pulse/stepguide-action`.
 * Zero external dependencies: resolves `.stepguide` files, validates schema + lint,
 * destructively bakes PNG redactions, exports offline HTML/Markdown via `step-guide-studio`,
 * writes `$GITHUB_OUTPUT`, and appends a Markdown table to `$GITHUB_STEP_SUMMARY`.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

function parseBool(raw, fallback) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const v = String(raw).trim().toLowerCase();
  if (v === 'true' || v === '1' || v === 'yes') return true;
  if (v === 'false' || v === '0' || v === 'no') return false;
  return fallback;
}

const workDir = path.resolve(process.env.INPUT_WORKING_DIRECTORY || '.');
const guidesInput = (process.env.INPUT_GUIDES || '**/*.stepguide').trim();
const outDirInput = (process.env.INPUT_OUT_DIR || 'dist/guides').trim();
const format = (process.env.INPUT_FORMAT || 'html').trim().toLowerCase();
const mode = (process.env.INPUT_MODE || 'tour').trim().toLowerCase();
const bake = parseBool(process.env.INPUT_BAKE, true);
const lint = parseBool(process.env.INPUT_LINT, true);
const failOnLintWarnings = parseBool(process.env.INPUT_FAIL_ON_LINT_WARNINGS, false);
const cliVersion = (process.env.INPUT_VERSION || 'latest').trim();
const localCliOverride = process.env.STEPGUIDE_CLI_PATH?.trim();

if (!['html', 'markdown', 'both', 'none'].includes(format)) {
  console.error(`::error::Invalid format "${format}". Expected html, markdown, both, or none.`);
  process.exit(1);
}
if (!['tour', 'guide'].includes(mode)) {
  console.error(`::error::Invalid mode "${mode}". Expected tour or guide.`);
  process.exit(1);
}

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', '.next', '.nuxt', 'coverage']);

function walkStepGuides(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      walkStepGuides(path.join(dir, entry.name), results);
    } else if (entry.isFile() && entry.name.endsWith('.stepguide')) {
      results.push(path.join(dir, entry.name));
    }
  }
  return results;
}

function globToRegex(pattern) {
  const normalized = pattern.replace(/\\/g, '/').replace(/^\.\//, '');
  let regexStr = '^';
  let i = 0;
  while (i < normalized.length) {
    if (normalized[i] === '*' && normalized[i + 1] === '*') {
      if (normalized[i + 2] === '/') {
        regexStr += '(?:.*/)?';
        i += 3;
      } else {
        regexStr += '.*';
        i += 2;
      }
    } else if (normalized[i] === '*') {
      regexStr += '[^/]*';
      i += 1;
    } else if (normalized[i] === '?') {
      regexStr += '[^/]';
      i += 1;
    } else {
      regexStr += normalized[i].replace(/[.+^${}()|[\]\\]/g, '\\$&');
      i += 1;
    }
  }
  regexStr += '$';
  return new RegExp(regexStr);
}

function discoverGuideFiles(input, cwd) {
  const tokens = input
    .split(/[\n,]/)
    .map(s => s.trim())
    .filter(Boolean);

  const found = new Set();
  const allGuides = walkStepGuides(cwd);

  for (const token of tokens) {
    const absDirect = path.resolve(cwd, token);
    if (fs.existsSync(absDirect)) {
      const stat = fs.statSync(absDirect);
      if (stat.isFile() && absDirect.endsWith('.stepguide')) {
        found.add(absDirect);
        continue;
      }
      if (stat.isDirectory()) {
        for (const file of walkStepGuides(absDirect)) {
          found.add(file);
        }
        continue;
      }
    }

    const matcher = globToRegex(token);
    for (const file of allGuides) {
      const rel = path.relative(cwd, file).replace(/\\/g, '/');
      if (matcher.test(rel)) {
        found.add(file);
      }
    }
  }

  return [...found].sort();
}

function runCli(args) {
  if (localCliOverride) {
    return execFileSync(process.execPath, [localCliOverride, ...args], {
      cwd: workDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }
  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const pkgSpec =
    cliVersion && cliVersion !== 'latest'
      ? `step-guide-studio@${cliVersion}`
      : 'step-guide-studio@latest';
  return execFileSync(npxCmd, ['--yes', pkgSpec, ...args], {
    cwd: workDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function deriveSlug(guidePath, cwd, usedSlugs) {
  const rel = path.relative(cwd, guidePath).replace(/\\/g, '/');
  const base = path.basename(guidePath, '.stepguide');
  let candidate =
    base === 'guide' && path.dirname(rel) !== '.'
      ? path.basename(path.dirname(guidePath))
      : base;
  candidate = candidate
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'guide';

  if (!usedSlugs.has(candidate)) {
    usedSlugs.add(candidate);
    return candidate;
  }
  let idx = 2;
  while (usedSlugs.has(`${candidate}-${idx}`)) idx += 1;
  const unique = `${candidate}-${idx}`;
  usedSlugs.add(unique);
  return unique;
}

const guideFiles = discoverGuideFiles(guidesInput, workDir);
if (guideFiles.length === 0) {
  console.error(`::error::No .stepguide files matched "${guidesInput}" in ${workDir}`);
  process.exit(1);
}

const outDirAbs = path.resolve(workDir, outDirInput);
if (format !== 'none') {
  fs.mkdirSync(outDirAbs, { recursive: true });
}

const usedSlugs = new Set();
const summaryRows = [];
let failed = false;

for (const guideFile of guideFiles) {
  const relGuide = path.relative(workDir, guideFile).replace(/\\/g, '/');
  const slug = deriveSlug(guideFile, workDir, usedSlugs);
  const rawGuide = JSON.parse(fs.readFileSync(guideFile, 'utf8'));
  const guideTitle = typeof rawGuide.title === 'string' ? rawGuide.title : slug;
  const stepCount = Array.isArray(rawGuide.steps) ? rawGuide.steps.length : 0;

  // 1. Validate (+ optional lint)
  const validateArgs = ['validate', guideFile];
  if (lint) validateArgs.push('--lint');

  let valResult;
  try {
    const out = runCli(validateArgs);
    valResult = JSON.parse(out);
  } catch (err) {
    const stdout = err?.stdout ? String(err.stdout) : '';
    const stderr = err?.stderr ? String(err.stderr) : String(err);
    console.error(`::error file=${relGuide}::Validation failed: ${stderr || stdout}`);
    failed = true;
    summaryRows.push({
      title: guideTitle,
      source: relGuide,
      steps: stepCount,
      status: 'FAILED (schema)',
      outputs: '-',
    });
    continue;
  }

  const lintWarnings = valResult?.lint?.counts?.warning ?? 0;
  const lintErrors = valResult?.lint?.counts?.error ?? 0;
  if (!valResult.valid || lintErrors > 0 || (failOnLintWarnings && lintWarnings > 0)) {
    console.error(
      `::error file=${relGuide}::Validation/lint failed (valid=${valResult.valid}, lintErrors=${lintErrors}, lintWarnings=${lintWarnings})`
    );
    failed = true;
    summaryRows.push({
      title: guideTitle,
      source: relGuide,
      steps: stepCount,
      status: `FAILED (${lintErrors} errors, ${lintWarnings} warnings)`,
      outputs: '-',
    });
    continue;
  }

  const exportedPaths = [];

  // 2. Export HTML
  if (format === 'html' || format === 'both') {
    const htmlDest = path.join(outDirAbs, `${slug}.html`);
    const expArgs = ['export-html', guideFile, '-o', htmlDest, '--mode', mode];
    if (bake) expArgs.push('--bake');
    try {
      runCli(expArgs);
      exportedPaths.push(path.relative(workDir, htmlDest).replace(/\\/g, '/'));
    } catch (err) {
      const stderr = err?.stderr ? String(err.stderr) : String(err);
      console.error(`::error file=${relGuide}::HTML export failed: ${stderr}`);
      failed = true;
    }
  }

  // 3. Export Markdown
  if (format === 'markdown' || format === 'both') {
    const mdDest = path.join(outDirAbs, `${slug}.md`);
    const mdArgs = ['export-md', guideFile, '-o', mdDest];
    if (bake) mdArgs.push('--bake');
    try {
      runCli(mdArgs);
      exportedPaths.push(path.relative(workDir, mdDest).replace(/\\/g, '/'));
    } catch (err) {
      const stderr = err?.stderr ? String(err.stderr) : String(err);
      console.error(`::error file=${relGuide}::Markdown export failed: ${stderr}`);
      failed = true;
    }
  }

  const statusText = lintWarnings > 0 ? `PASS (${lintWarnings} lint warning)` : 'PASS';
  summaryRows.push({
    title: guideTitle,
    source: relGuide,
    steps: stepCount,
    status: statusText,
    outputs: exportedPaths.length > 0 ? exportedPaths.map(p => `\`${p}\``).join(', ') : 'validate-only',
  });
  console.log(`${statusText}  ${relGuide} (${stepCount} steps) -> ${exportedPaths.join(', ') || 'validated'}`);
}

// Write GitHub Action outputs
const githubOutput = process.env.GITHUB_OUTPUT;
if (githubOutput) {
  fs.appendFileSync(
    githubOutput,
    `guides-count=${guideFiles.length}\nout-dir=${path.relative(workDir, outDirAbs).replace(/\\/g, '/') || '.'}\n`,
    'utf8'
  );
}

// Write GitHub Step Summary
const githubSummary = process.env.GITHUB_STEP_SUMMARY;
if (githubSummary) {
  const esc = s => String(s).replace(/\|/g, '\\|');
  const lines = [
    '## Step Guide Studio Action Summary',
    '',
    '| Guide | Source | Steps | Status | Exported |',
    '| :--- | :--- | ---: | :--- | :--- |',
    ...summaryRows.map(
      r => `| ${esc(r.title)} | \`${esc(r.source)}\` | ${r.steps} | ${esc(r.status)} | ${r.outputs} |`
    ),
    '',
  ];
  fs.appendFileSync(githubSummary, `${lines.join('\n')}\n`, 'utf8');
}

if (failed) {
  process.exit(1);
}
