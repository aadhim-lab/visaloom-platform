# Visavara

A corporate visa platform with supervised assistants. Employees request visas, managers approve trips, a travel coordinator handles escalations, and a visa team runs each case until the passport is back.

This is a proof of concept. People, fees, appointments and couriers are samples. Email and online payment are built and stay simulated until you add your own accounts.

## What it does

| Area | Details |
| --- | --- |
| Official trips | One to four colleagues on one request, manager approval (also from a signed link in the email), 24-hour escalation to the travel coordinator, checklist, invoice |
| Personal trips | Up to 4 adults, 4 children and 4 infants, fee breakdown with GST, online or offline payment, refunds |
| Documents | 21 countries. The list holds only what that country asks for that trip and that traveller, says who prepares each paper, and reuses papers already held. Files are stored encrypted |
| Cases | Ordered statuses with conditions, appointments, courier steps, refusal advice, activity record |
| Demo | Everyone who tries it works in one shared sample company, so a change on one device shows on the others within seconds. An added file, and what was read from it, stays with the device that added it. Starts fresh once a week |
| Help | After 40 quiet seconds, or two failed tries, the page checks itself, says what is missing and offers to do it. A trip left for a day gets one reminder |
| Accounts | Demo roles, or a lasting company account with people, join codes, roles and cost codes |
| Reports | Filters, plain-English questions, Excel-ready CSV export |
| Travel agents | Apply for clients on screen or through the API at `/api/v1` |
| Privacy | Itemised notice, consent, download, correction, deletion and complaints with due dates |
| Languages | English, and Hindi for travellers, managers and travel agents (`public/hi.js`) |

## Where the visa rules come from

`src/countries.js` holds every rule with its source and the date it was read. A source marked `false` is a guide and not a consulate, and the screen says "Sample rules, not yet checked with the consulate". Check every country with its visa centre before real use, and again whenever a rule changes.

## Switch on real services

| Setting | Effect |
| --- | --- |
| `MAIL_API_KEY`, `MAIL_API_MAILBOX` | Sends real email through a Hostinger mailbox. In the demo a visitor confirms their own address with a code first, and only that address gets the messages |
| `SMTP_URL`, `MAIL_FROM` | The same through any other mail server |
| `DEMO_SHARED=0` | Gives every demo visitor a private company instead of the shared one |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Payment links for personal trips. Without them payment is simulated |
| `HELPLINE`, `GRIEVANCE_NAME`, `GRIEVANCE_CONTACT`, `BANK_DETAILS` | Replace the "to be added" labels on screen and on invoices |
| `SITE_URL` | Address used in email links |

Text and WhatsApp messages open ready to send on the user's own phone. Sending them automatically needs a provider. Courier, insurance, eSIM, forex and consulate calendars have no provider yet and are marked as simulated.

## The assistants

On screen they carry the name IntelliAadhi. The privacy notice says that documents are read automatically.

| Assistant | Does | Cannot do |
| --- | --- | --- |
| Trip copilot | Asks only for what it does not know, fills in and checks the application, sends it after one agreement, then completes the checklist | Send without that agreement, or approve a trip |
| Document checker | Reads a file and extracts fields. Plain code compares them with the application | Verify a document |
| Case assistant | Suggests reminders, appointments and the next status | Approve trips, submit to a consulate or record a decision |
| Letter writer, approval brief, report assistant | Draft text or filters from case facts | Change anything |
| Follow-up assistant, escalation timer | Reminds after a day without progress, moves approvals unanswered for 24 hours | Decide anything |

Exact rules answer first. What they miss goes to one of these, and every screen says which one answered:

| Setting | The assistants run on |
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

### Test the whole journey

`e2e/flow.mjs` plays one trip from a sentence to the returned passport on two devices at once, a computer and a phone, then opens every page of every role. It drives real browsers and needs only their WebDriver programs.

```bash
URL=http://localhost:3000 node e2e/flow.mjs chrome firefox webkit
```

## Layout

```
server.js          starts the web server and background jobs
src/countries.js   rules for each country, with source and date
src/rules.js       business rules: documents, fees, readiness, status order
src/service.js     permissions and every change to a case
src/account.js     accounts, companies, people, privacy requests, API keys
src/mail.js, src/pay.js   email and payment links
src/agents.js      the assistants and their tools
src/concierge.js   the copilot's questions, checks and submission
src/follow.js      demo messages to a confirmed address
src/ai.js          Claude calls and the daily limit
src/local.js       the open model on your own server
src/app.js         HTTP routes, sign-in, limits
src/seed.js        the sample company
public/            the interface, no build step
e2e/               the whole journey in real browsers
deploy/            the open model's server definition
```

See [docs/security.md](docs/security.md) for the security model and what is still needed before real customers use it.
