# Security

## In place

- Passport, PAN, traveller, document and agent-run data is encrypted with AES-256-GCM before it reaches the database. Names, travel dates and case status are not.
- Permissions are checked on the server for every row. Agents call the same functions as the signed-in person, so they never have more access.
- Uploaded files are encrypted before they are stored and deleted 30 days after a case closes. File type is checked by content. Each time the visa team opens a file, the case record says so.
- Managers and coordinators see the trip, but not passport numbers or files. In a group, travellers see only their own papers.
- Passwords are stored as scrypt hashes. Repeated failures lock an account for 15 minutes. A company account needs a verified email at the company's own domain.
- Approval links in emails are signed, name one request and one approver, and stop working once the request is decided or has moved on.
- API keys are stored as hashes, act only as their owner and can be removed at once.
- People can download, correct and ask to delete their data. Requests carry a due date.
- Sessions use random tokens stored as hashes, in HttpOnly, SameSite=Strict cookies.
- Strict content security policy, rate limits, parameterised SQL, cross-site write protection.
- Every change is written to the case activity record, with agent actions marked.
- Consent and the version of the privacy notice are recorded with each application. A parent or guardian must agree for anyone under 18.
- Demo visitors share one sample company, renewed every 7 days. A file added there, and what was read from it, is shown only to the device that added it and is deleted within a day. The sample people cannot be switched off, and visitors are told to use made-up details.
- Demo messages leave the site only to an address whose owner confirmed it with a code, at most 30 in 24 hours. The address is stored encrypted.
- Text from documents and applications is treated as data in every prompt. Agent actions that matter wait for a person.

## Needed before real customers

- Single sign-on, two-step sign-in, and the demo roles and on-screen codes switched off
- Your own email, SMS, WhatsApp, payment and courier accounts, and consulate or visa centre links
- A named grievance officer and a staffed helpline
- Licensed partners for insurance and forex
- File storage outside the database once volumes grow, and a virus scan for uploads
- Verified fees and document rules for each country, with someone responsible for keeping them current
- Key rotation and a managed secret store, tested backups, monitoring and alerts
- An external penetration test, and a legal review under India's DPDP Act, including consent wording, retention and breach response
- A data processing agreement and retention terms with the AI provider
