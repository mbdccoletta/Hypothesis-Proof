<!--
Thanks for opening a pull request. To get it merged smoothly:
1. Read CONTRIBUTING.md.
2. Use a Conventional Commits title, e.g. "feat: show affected entities per area" or "fix: keep the follow-up question in UTC".
3. If the PR is unfinished, open it as a draft.
-->

## Description

<!-- Why this change, and what it changes. Link the issue if there is one. -->

## Related Issues

Closes #

## How can this be tested?

<!-- Steps a reviewer can follow: which screen, which environment, what to look for. -->

## Screenshots

<!-- For UI changes: the screen in the dark and the light theme. Delete for non-UI changes. -->

## Checklist

- [ ] Type check passes (`npx tsc --noEmit -p ui/tsconfig.json` in `appengine/`)
- [ ] Tests pass (`node --test reliability/tests/*.test.mjs`)
- [ ] Accuracy is unchanged: results, numbers and SRE Agent evidence are the same as before (say how you checked)
- [ ] Query cost checked for changed queries: GiB scanned before and after (from `dt.system.events`)
- [ ] UI uses Strato components and tokens, and works in the dark and the light theme
- [ ] No tenant data, environment URLs, tokens or personal data in code, tests or screenshots
- [ ] If the investigation workflow changed: `WORKFLOW_VERSION` bumped and `workflow-v4/` sources in sync
- [ ] App version bumped in `appengine/app.config.json` when this PR is meant to be deployed
