# Security

## In place

- Passport, PAN, traveller, document and agent-run data is encrypted with AES-256-GCM before it reaches the database. Names, travel dates and case status are not.
- Permissions are checked on the server for every row. Agents call the same functions as the signed-in person, so they never have more access.
- Uploaded files are read in memory and discarded. File type is checked by content.
- Sessions use random tokens stored as hashes, in HttpOnly, SameSite=Strict cookies.
- Strict content security policy, rate limits, parameterised SQL, cross-site write protection.
- Every change is written to the case activity record, with agent actions marked.
- Consent to process passport data is recorded with each application.
- Each demo visitor gets an isolated workspace, deleted after 7 days.
- Text from documents and applications is treated as data in every prompt. Agent actions that matter wait for a person.

## Needed before real customers

- Company sign-in (SSO) in place of the open demo roles and on-screen codes
- Email and SMS delivery, a payment gateway, and consulate or visa centre links
- Verified fees and document rules for each country, with someone responsible for keeping them current
- Key rotation and a managed secret store, tested backups, monitoring and alerts
- An external penetration test, and a legal review under India's DPDP Act, including consent wording, retention and breach response
- A data processing agreement and retention terms with the AI provider
