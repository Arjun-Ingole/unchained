# Security

## Report a problem

Please don't describe a vulnerability in a public issue. Use **Report a vulnerability** on the repository's Security tab. If that isn't there, open an issue that only says you have something to report, and you'll get a private way to send it.

Unchained isn't released yet, so only the newest version on `main` gets fixes.

## Know this before you rely on it

- No person from outside has audited it. AI agents wrote and reviewed most of the code.
- Sign-in was tested against a simulated provider, not real Google, Okta or Entra accounts.
- The container setup hasn't run on a real server yet. [What was tested](docs/deploying.md#what-was-tested).

## What it protects against

- **Seeing or doing more than allowed.** The interface, the API and agents go through the same code, which checks each request. Nothing is allowed unless a definition says so.
- **An agent that is tricked.** It can't change anything by itself, and never sees sensitive columns.
- **Doing something twice in another service.** A change whose outcome nobody knows holds the record until someone settles it.
- **Approving your own work.** Whoever asked can't approve, and neither can their agent.
- **Overwriting someone else's change.** A change stops if the record isn't the version the person saw.
- **Quiet changes to the audit log.** Ordinary SQL can't change an entry, and each is signed with the one before it.
- **Attacks through the browser.** A strict content security policy, cookies that scripts can't read, and a check of where each request comes from.
- **SQL injection.** Values are only ever sent as parameters.

## What it doesn't

- **Code in your app.** Actions, endpoints and custom pages are trusted. Review them like server code, and give the database user few rights.
- **An admin who adds a second account** and approves their own work with it. It is logged, not prevented.
- **Someone with both the secret and the system database.** They can write false entries that look genuine.
- **Newest entries cut off** by someone who controls the system database, unless you [keep checkpoints elsewhere](docs/deploying.md#proof-that-the-audit-log-is-complete).
- **Changes made outside the app,** straight in your database. The log doesn't know about them.
- **Text in your data that misleads an agent** into telling its owner something wrong.
- **Floods of requests.** Rate limits count per copy of the app and are no defence against a large attack.

The rules the code must keep are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#rules-that-keep-it-safe).
