# CoffeeShop.chat

CoffeeShop.chat is a location-based, **anonymous** social chat app: no sign-up form, no phone
number, no real name. You get an anonymous profile, see who is around you (at coarse, grid-snapped
precision), chat one-to-one, post to a local feed, and play trivia duels.

The codebase is called **GeoWhisper** internally — you will see that name in package names,
database names and paths.

The reference instance runs at [coffeeshop.chat](https://coffeeshop.chat) (a public beta,
open since 1 January 2027). It is run as a **non-commercial project**: nothing is sold, and no
revenue is taken from it.

## What's in the repository

| Path | What it is |
|---|---|
| `client/` | Web app — React + Vite, Radix UI / shadcn/ui |
| `server/` | API and WebSocket server — Express, Drizzle ORM, PostgreSQL + PostGIS |
| `mobile/` | Android / iOS app — React Native (bare, not Expo) |
| `shared/` | Database schema and validation shared by client, server and mobile |
| `docs/` | The knowledge base — start at [`docs/main.md`](docs/main.md) |

## Run it

The quickest way is the containerised stack (app + Postgres + a one-shot schema migration):

```bash
cp .env.example .env        # then fill in the values it asks for
docker compose up --build
```

To develop without Docker you need Node.js 24 and PostgreSQL 14+:

```bash
npm install
cp .env.example .env        # set DATABASE_URL
npm run db:push             # create the schema
npm run dev                 # server + web client on PORT (default 5000)
```

More detail:

- Local setup — [`docs/01_development/01_local_setup.md`](docs/01_development/01_local_setup.md)
- Running your own server, which the official app can connect to —
  [`docs/03_hosting/08_run_your_own_server.md`](docs/03_hosting/08_run_your_own_server.md)
  (the rest of [`docs/03_hosting/`](docs/03_hosting/) has the deployment detail)
- Mobile app — [`mobile/README.md`](mobile/README.md)

## Building your own client

The server speaks plain HTTPS + JSON and a WebSocket; the reference is
[`docs/01_development/06_api_and_websocket.md`](docs/01_development/06_api_and_websocket.md).
`GET /api/server-info` says what a server is and carries an `apiVersion` number, which rises only
when a change would break an existing client. Apart from that number there is **no stability
promise yet** — expect additions while the interface settles.

## Trivia content

**No trivia questions are included in this repository.** A fresh database starts with a small
seed set, and you fill the pool yourself with the import and generation scripts described in
[`CLAUDE.md`](CLAUDE.md) and the knowledge base.

Those scripts can pull from third-party sources that carry their own licences, which are
separate from the licence of this code:

- [Open Trivia Database](https://opentdb.com) — CC BY-SA 4.0 (attribution, share-alike)
- [The Trivia API](https://the-trivia-api.com) — CC BY-NC 4.0 (attribution, **non-commercial use only**)

If you import from them, you are responsible for meeting those terms on your instance, including
crediting the source. The reference instance at coffeeshop.chat uses questions from both, along
with questions written for the project.

## Contributing and security

- [`CONTRIBUTING.md`](CONTRIBUTING.md) — how to set up, what checks must pass, and how
  contributions are licensed.
- [`SECURITY.md`](SECURITY.md) — how to report a vulnerability privately.

## Licence

Copyright © 2025–2026 Muntasir Hasan and contributors.

This program is free software: you can redistribute it and/or modify it under the terms of the
GNU Affero General Public License as published by the Free Software Foundation, either version 3
of the License, or (at your option) any later version. See [`LICENSE`](LICENSE).

In short: you may run, study, change and share this software. If you run a modified version as a
network service, you must offer your users the source code of your version.

The licence covers the code. It does **not** grant rights to:

- the **CoffeeShop.chat** name, logo and domain — forks and other instances must use their own
  name and must not present themselves as the official service;
- the bundled fonts in `mobile/assets/fonts/`, which are under the SIL Open Font License;
- third-party trivia content (see above).
