# Security policy

CoffeeShop.chat is used by anonymous people who share an approximate location, so security and
privacy reports are taken seriously.

## Reporting a vulnerability

**Please do not open a public issue for a security problem.**

Report it privately, by either route:

1. **GitHub private vulnerability reporting** — on this repository, open the **Security** tab and
   choose **Report a vulnerability**.
2. **Email** — support@coffeeshop.chat, with `SECURITY` at the start of the subject line.

Please include what you found, how to reproduce it, and what an attacker could do with it. If the
report concerns the live service at coffeeshop.chat, say so.

You should get an acknowledgement within 7 days. This is a small, non-commercial project, so there
is no bug bounty, but reporters are credited in the fix unless they ask not to be.

## Testing rules

- Test against **your own instance** wherever you can — the whole stack runs locally with
  `docker compose up --build`.
- On the live service, do not access, change or delete other people's data, do not try to locate or
  identify other users, and do not run anything that degrades the service (load tests, floods,
  automated scanning at volume).
- Give a reasonable time for a fix before disclosing publicly.

## What is in scope

- The code in this repository (web client, server, mobile app).
- The live service at coffeeshop.chat.

Of particular interest: anything that reveals a user's precise location or identity, lets one user
act as another, bypasses blocking / reporting / moderation, or bypasses rate limits in a way that
allows mass collection of user data.

## Supported versions

Only the current `main` branch is supported. Fixes are not back-ported.

## Where the security model is described

The design and its known limitations are documented in [`docs/08_security/`](docs/08_security/).
