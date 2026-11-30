# Contributing

Thanks for wanting to help. This file covers what you need to get a change merged.

## Before you start

- For anything larger than a small fix, open an issue first so the approach can be agreed before
  you spend time on it.
- **Security problems do not go in public issues** — see [`SECURITY.md`](SECURITY.md).
- This app is used by anonymous people who share an approximate location. Changes that touch
  location, identity, moderation or logging get extra scrutiny; read
  [`docs/08_security/`](docs/08_security/) first.

## Set up

Follow [`docs/01_development/01_local_setup.md`](docs/01_development/01_local_setup.md), or run
`docker compose up --build`. The test suite needs its own database:

```bash
bash scripts/setup-test-db.sh
```

## Checks that must pass

Web and server (from the repository root):

```bash
npm run check    # TypeScript
npm run lint     # ESLint — errors fail CI
npm test         # Vitest + supertest
```

Mobile (from `mobile/`):

```bash
npx tsc --noEmit
npm run lint
npm test
```

Mobile type errors are treated as real failures — do not leave them to accumulate.

## What a good pull request looks like

- One topic per pull request, with tests for behaviour you add or change.
- **Documentation is part of the change.** If you change a feature, an endpoint, the architecture,
  hosting, security, operations, a dependency or an environment variable, update the matching
  section under [`docs/`](docs/main.md) in the same pull request. API and WebSocket changes go in
  [`docs/01_development/06_api_and_websocket.md`](docs/01_development/06_api_and_websocket.md).
- Database changes are made in `shared/schema.ts`. Read the migration notes in
  [`CLAUDE.md`](CLAUDE.md) before renaming constraints or adding unique indexes to populated tables.
- Never log personal data: no coordinates, city or country, and nothing that links a username to a
  location.
- New screens follow the existing visual system ("Café Quotidien"). Mobile code reads colours via
  `useAppTheme()` rather than hard-coded values.
- Do not commit secrets, real user data, or machine-specific paths.

## Licence of contributions

The project is licensed under the GNU Affero General Public License, version 3 or later
([`LICENSE`](LICENSE)). By submitting a contribution you agree that it is licensed under the same
terms, and you confirm that you have the right to submit it. There is no separate contributor
agreement, and you keep the copyright in what you write.

Do not add third-party code or content unless its licence is compatible with the AGPL, and say
where it came from in the pull request.
