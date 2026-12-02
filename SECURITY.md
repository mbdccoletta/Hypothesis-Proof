# Security Policy

## Reporting a vulnerability

Please do not open a public issue. Report it privately through
[GitHub security advisories](https://github.com/mbdccoletta/Hypothesis-Proof/security/advisories/new).
Include the affected version, the steps to reproduce and the impact.

## Scope notes

- The app runs inside Dynatrace AppEngine with the scopes listed in `appengine/app.config.json`.
- Settings writes (anomaly detection fixes) happen only after the user validates and confirms them in the app.
- Agent text is rendered escaped or through the Strato Markdown component.
