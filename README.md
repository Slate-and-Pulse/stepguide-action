# Step Guide Studio GitHub Action (`Slate-and-Pulse/stepguide-action`)

Validate `.stepguide` files, destructively bake PNG PII redactions into image pixels, and export self-contained **offline interactive HTML** or **Markdown** walkthroughs in 3 lines of YAML.

Powered by **[Step Guide Studio](https://stepguide.studio/)** (`step-guide-studio` CLI).

## Quick Start

```yaml
- name: Validate and export visual walkthroughs
  uses: Slate-and-Pulse/stepguide-action@v1
  with:
    guides: 'docs/guides/**/*.stepguide'
    out-dir: 'dist/guides'
```

## Full Playwright + Docs CI Pipeline

Pair `playwright-stepguide` (to refresh screenshots from E2E tests) with `stepguide-action@v1` (to validate, bake redactions, and publish):

```yaml
name: Build Interactive Walkthroughs

on:
  push:
    branches: [main]
  pull_request:

jobs:
  walkthroughs:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: '22'
      - run: npm ci
      - run: npx playwright test

      - name: Validate, bake redactions, and export offline HTML
        id: guides
        uses: Slate-and-Pulse/stepguide-action@v1
        with:
          guides: 'docs/guides/**/*.stepguide'
          out-dir: 'dist/guides'
          format: 'html'
          mode: 'tour'
          bake: 'true'
          lint: 'true'

      - uses: actions/upload-artifact@v4
        with:
          name: interactive-walkthroughs
          path: ${{ steps.guides.outputs.out-dir }}
```

## Inputs

| Input | Default | Description |
| :--- | :--- | :--- |
| `guides` | `**/*.stepguide` | Glob pattern, directory, or newline/comma-separated list of `.stepguide` files |
| `out-dir` | `dist/guides` | Output directory for exported HTML and/or Markdown files |
| `format` | `html` | `html`, `markdown`, `both`, or `none` (validate only) |
| `mode` | `tour` | Default viewer mode for HTML exports (`tour` or `guide`) |
| `bake` | `true` | Destructively bake PNG redactions into pixels before export |
| `lint` | `true` | Run blind-agent quality lint checks alongside Schema v1 validation |
| `fail-on-lint-warnings` | `false` | Fail the step if lint warnings are present |
| `version` | `latest` | Version of `step-guide-studio` npm package to use |
| `working-directory` | `.` | Working directory for resolving `guides` and `out-dir` |

## Outputs

| Output | Description |
| :--- | :--- |
| `guides-count` | Total number of `.stepguide` files validated and processed |
| `out-dir` | Resolved output directory containing exported guides |

Also appends a clean Markdown summary table directly to `$GITHUB_STEP_SUMMARY`.

## Links
- **Step Guide Studio:** https://stepguide.studio/
- **Playwright Fixture & Reporter (`playwright-stepguide`):** https://www.npmjs.com/package/playwright-stepguide
- **CLI & MCP Server (`step-guide-studio`):** https://www.npmjs.com/package/step-guide-studio
- **Support & Issues:** https://github.com/Slate-and-Pulse/support/issues
