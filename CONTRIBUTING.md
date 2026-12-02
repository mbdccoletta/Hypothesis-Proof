# Contributing to Hypothesis Proof

Thanks for helping. This guide covers how to set up, what a pull request needs, and the rules this app follows.

## Setup

```bash
cd appengine
npm ci
# set environmentUrl in app.config.json to your Dynatrace environment
npx dt-app dev
```

Run the checks the CI runs:

```bash
cd appengine && npx tsc --noEmit -p ui/tsconfig.json
cd .. && node --test reliability/tests/*.test.mjs
```

## Pull request process

1. Open an issue first for larger changes.
2. Create a branch: `feat/<name>`, `fix/<name>`, `chore/<name>`.
3. Keep the PR focused; fill in the template (description, how to test, checklist).
4. Use a [Conventional Commits](https://www.conventionalcommits.org) title. The `PR title` check enforces it.
5. Every PR needs green CI (type check, tests, tenant data check) and one approval from a code owner.

### Commit and PR title types

| Type | Use for |
|---|---|
| `feat` | New behavior users see |
| `fix` | Bug fix |
| `perf` | Same results, faster or cheaper |
| `refactor` | Code change with no behavior change |
| `test` | Tests only |
| `docs` | Documentation only |
| `ci` | CI and repository tooling |
| `chore` | Dependencies, maintenance |

## Rules this app follows

- **Never reduce accuracy.** A speed or cost change must give the same results, numbers and SRE Agent evidence. Show it: compare old and new query results on the same window.
- **Measure query cost.** For a changed query, give the GiB scanned before and after (`dt.system.events`, `event.kind == "QUERY_EXECUTION_EVENT"`). Filter on `event.kind` or the table's natural key first; a filter placed after `fieldsAdd` can scan the whole table.
- **Do not cast doubt on the SRE Agent.** The app adds platform evidence to the agent's answer; wording never discredits it.
- **Use Dynatrace mechanisms first**: Davis analyzers and events, platform apps through intents, Strato components and tokens. Do not build an app feature where a native one exists.
- **Strato look**: components from `@dynatrace/strato-components`, tokens for color, type and radius, dark and light theme.
- **No tenant data** in code, tests, fixtures or screenshots: no environment URLs, tokens, tenant ids, personal data.
- **Workflow changes**: bump `WORKFLOW_VERSION` (`appengine/ui/app/workflow/version.ts`), keep `workflow-v4/` sources in sync (the tests compare them), and validate any DQL in the workflow before merging.
- **English UI**, short labels, sentence case.

## Reporting bugs and ideas

Use the issue templates. For security problems, use private disclosure (see [SECURITY.md](SECURITY.md)).
