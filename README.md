# Visaloom

A corporate visa platform with supervised AI agents. Employees request visas, managers approve trips, a travel coordinator handles escalations, and a visa team runs each case until the passport is back.

This is a proof of concept. All people, fees and appointments are samples, and payment is simulated.

## What it does

| Area | Details |
| --- | --- |
| Official trips | Request, manager approval, 24-hour escalation to the travel coordinator, checklist, invoice |
| Personal trips | Up to 4 adults, 4 children and 4 infants, fee breakdown with GST, online (simulated) or offline payment |
| Cases | Dual document checklist, ordered statuses with conditions, appointments, activity record |
| Reports | Filters, plain-English questions, Excel-ready CSV export |
| Roles | Employee, reporting manager, travel coordinator, visa operations. Enforced on the server for every row |

## The agents

| Agent | Does | Cannot do |
| --- | --- | --- |
| Trip copilot | Turns a sentence into a draft, answers status and checklist questions | Submit an application |
| Document checker | Reads a file and extracts fields. Plain code compares them with the application | Verify a document |
| Case agent | Suggests reminders, appointments and the next status | Approve trips, submit to a consulate or record a decision |
| Letter writer, approval brief, report assistant | Draft text or filters from case facts | Change anything |
| Escalation agent | Moves approvals unanswered for 24 hours. A timer, no AI | |

Exact rules answer first. What they miss goes to one of these, and every screen says which one answered:

| Setting | Agents run on |
| --- | --- |
| `ANTHROPIC_API_KEY` | Claude, through the Messages API with a tool loop in `src/ai.js`. The default model, Claude Opus 5.6, requires 30-day data retention at Anthropic |
| `LOCAL_AI_URL` and `LOCAL_AI_KEY` | A small open model on your own server (`src/local.js`, set up with `deploy/ai-server.yml`). It reads trip messages, report questions and document pictures. Letters, briefs and case suggestions stay on built-in rules, because a small model gets facts wrong there |
| Neither, or when the model is down | Built-in rules |

## Run it

Needs Node 20 or later and MySQL 8 or MariaDB 10.6 or later.

```bash
cp .env.example .env      # set DB_PASSWORD and APP_KEY
npm ci
node --env-file=.env server.js
```

Tables are created on first start. Run the tests against a separate, empty database with `DB_NAME=visaloom_test npm test`.

## Layout

```
server.js          starts the web server and background jobs
src/rules.js       business rules: documents, fees, readiness, status order
src/service.js     permissions and every change to a case
src/agents.js      the agents and their tools
src/ai.js          Claude calls and the daily limit
src/local.js       the open model on your own server
src/app.js         HTTP routes, sign-in, limits
src/seed.js        the sample workspace each visitor gets
public/            the interface, no build step
deploy/            the open model's server definition
```

See [docs/security.md](docs/security.md) for the security model and what is still needed before real customers use it.
