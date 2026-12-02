# Hypothesis Proof

<img src="branding/hypothesis-proof-icon.svg" width="96" alt="Hypothesis Proof icon">

A Dynatrace AppEngine app that shows how the Dynatrace SRE Agent reached its root cause: every hypothesis it raised, the evidence it checked, and which pieces the platform confirmed by re-running the agent's own queries.

- **Overview**: problems, anomalies and signals of the period grouped by area, with impact (users and affected entities), smart sorting, and the Davis seasonal baseline and forecast.
- **Investigations**: each situation or problem sent to the SRE Agent, with its answer, how well the data confirms it, and whether the condition its suggested fixes target is still present.
- **Investigation page**: Question, Answer (the agent's RCA), Reasoning (the hypotheses canvas with re-run evidence) and How to fix (suggested fixes with a check that re-runs their condition). Open questions the agent left can be asked again as a focused follow-up run.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Pull requests use a Conventional Commits title and need green CI and a code owner approval.

## Layout

| Folder | What it holds |
|---|---|
| `appengine/` | The app (React + Strato). `ui/app/workflow/` holds the investigation workflow the app creates in an environment. |
| `workflow-v4/` | Sources of the workflow's JavaScript tasks and agent prompts. |
| `reliability/` | Node tests for the ranking, situations, verifier and workflow. Tests that need real investigation runs skip without them. |
| `branding/` | App icon. |

## Run

```bash
cd appengine
npm install
# set environmentUrl in app.config.json to your environment, then:
npx dt-app dev
```

Tests:

```bash
node --test reliability/tests/*.test.mjs
```

The investigation workflow runs the built-in Dynatrace SRE Agent. Custom apps cannot create workflows, so the app hands it over: on the Overview choose "Set up", download the workflow JSON and upload it in Workflows (or apply it with dtctl).

The workflow runs as the user who owns it. Before the first investigation, open Workflows → Settings → Authorization settings and allow: `storage:events:read`, `storage:logs:read`, `storage:metrics:read`, `storage:spans:read`, `storage:entities:read`, `storage:buckets:read`, `storage:smartscape:read`, `document:documents:write`, `automation:workflows:read`. Without them every investigation fails on its first query; if one cannot be allowed, ask an environment admin.

Analyses start only when someone asks; at most two run at a time.
