# Run Your Own Server

CoffeeShop.chat is open source (AGPL-3.0-or-later), and the official mobile app is not tied to
one server. On its welcome screen a person can tap **Use a different server**, type your server's
address (or open a link you gave them), read who runs it, and join. This page is for the person
running that server.

It sits on top of two pages that already exist: [Running with Docker](./05_running_with_docker.md)
(what the stack is) and [Hetzner Deployment](./06_hetzner_deployment.md) (a worked single-VPS
runbook; the steps are the same on any Linux host with Docker).

## 1. What you need

- A host name you control, pointing at a Linux host with Docker, with ports 80 and 443 open.
- **HTTPS.** The app refuses plain `http://` servers. The bundled Caddy container gets a
  certificate by itself once DNS points at the host.
- **One host name per server.** Sign-in cookies are kept per host name and ignore the port, so two
  servers on the same name with different ports would share a sign-in. Give each its own name.

## 2. Bring up the stack

```bash
git clone <repo-url> coffeeshop && cd coffeeshop
cp .env.production.example .env.production && chmod 600 .env.production
```

In `.env.production`, these are the settings that matter on a server of your own:

| Setting | Set it to |
|---|---|
| `POSTGRES_PASSWORD`, and the same password inside `DATABASE_URL` | `openssl rand -hex 24` |
| `IP_HASH_SECRET` | `openssl rand -hex 32` |
| `ALLOWED_ORIGINS` | your own origin, e.g. `https://chat.example.org` |
| `CANONICAL_HOST` | your host name, e.g. `chat.example.org` — left as it is, an http→https redirect for an unknown `Host` header would send people to coffeeshop.chat |
| `APP_URL` | `https://chat.example.org` — the base of every link in the emails your server sends |
| `RESEND_API_KEY` + `FROM_EMAIL` | a sender you have verified with Resend. Without them no email goes out: no login links, no password reset, no emailed invitations |
| `INVITE_GATE_ENABLED` | `true` if the server should start invitation-only. It only sets the first joining rule; step 4 replaces it |
| `ADMIN_TWO_STEP_KEY` | `openssl rand -hex 32` — required: without it nobody can sign in to the admin panel |
| `ADMIN_PANEL_PATH` | optional: an address of your own for the admin panel |
| `TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY` | optional: a Cloudflare Turnstile widget for your own host name, to keep automated sign-ups out. Set both or neither, and name Cloudflare in your privacy policy |

In `deploy/Caddyfile`, replace the site address with your host name and the `email` in the global
block with your own (it receives certificate notices). The last block redirects
`www.coffeeshop.chat` to the main address: put your own `www` name and address in it, or delete
it if you have no `www` DNS record. Left as it is, Caddy keeps asking for a certificate it cannot get.

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
curl -sS https://chat.example.org/api/health
curl -sS https://chat.example.org/api/server-info
```

The last command must answer with JSON that contains `"software":"coffeeshop"`. That answer is
what the app checks before it will connect.

**If you changed the code, say where yours is.** The licence (AGPL-3.0) asks that people who use
your server can get the source of what it runs. The answer above carries `links.source`, which the
app shows under Settings → Source code. By default it points at the official repository; set
`SOURCE_CODE_URL` in `.env.production` to your own repository if you run modified code.

## 3. Create your admin account

Run `scripts/createAdmin.ts` where `DATABASE_URL` points at your server's database — for the
Docker stack, inside the `app` container:

```bash
docker compose -f docker-compose.prod.yml --env-file .env.production exec app \
  npx tsx scripts/createAdmin.ts --email you@example.org
```

At your first sign-in the panel asks you to set up the second sign-in step: scan a QR code with
any authenticator app (Google Authenticator, Microsoft Authenticator, 2FAS, Aegis, Passwords on
iPhone) and keep the 10 backup codes it shows. Every admin needs it; there is no switch to turn it
off.

Roles, password rules, the second step and the panel's address are in
[User and Admin Management](../07_business_process/02_user_and_admin_management.md).

## 4. Say who you are, and who may join

Sign in to the admin panel and open the **Joining** tab.

- **Server** — the name people see, who runs it, and a contact. All three are public: the app
  shows them on its confirmation screen before anyone joins. Leave the name empty and people see
  your host name.
- **Who can join** — anyone, people with an invitation code, people who are at your venue, or
  either of the last two. See [API and WebSocket Reference](../01_development/06_api_and_websocket.md)
  ("Invite gate") for exactly how each rule behaves. Two things to know about the venue rules:
  a phone's location can be faked, and the venue's position can be worked out by anyone — never
  use a private address.

Both apply at once; nothing needs a restart.

## 5. Your own Terms, Privacy Policy and Child Safety Policy

The three documents in `client/public/` — `TOS.md`, `PRIVACY.md`, `CHILD-SAFETY.md` — are
**CoffeeShop.chat's**. They name its operator, its jurisdiction and its promises. Replace all
three with your own before you let anyone in, then rebuild (`up -d --build`).

Someone who opens one of these files in a browser is sent to the page that draws it (`/terms`, `/privacy`, `/child-safety`); the apps and the website fetch the file itself.

The app shows your `TOS.md` at sign-up and will not let anyone create an account on your server
if it cannot load that file.

You are the operator: reports, blocks and moderation on your server come to you (the admin
panel's Reports and Posts tabs), and so do the legal duties that go with hosting other people's
messages. CoffeeShop.chat cannot see or act on anything on your server, and the app tells people
so before they join.

## 6. What the official app does, and does not do, on your server

| | On your server |
|---|---|
| Chat, the local feed, trivia duels, friends, profiles | Work |
| Signing up, logging in with a password | Work |
| Your joining rule, including "nearby" | Works |
| **Push notifications** | **Do not work.** The app can receive push only through the Firebase project it was built with; your server would have to send through that same project, which only its owner can arrange. The app registers no device token with your server and says so in Settings |
| **Earning Beans** | **Does not work.** Earning needs device attestation that is tied to the official app's store listing. The app sends no attestation to a server that reports `features.beanEarning: false` |
| Emailed login and verification links | Open **your website** in the browser, not the app. Password login in the app works |
| Being listed anywhere | No. There is no directory of servers. People reach yours by typing its address or opening a link |

To get push and Bean earning on your own server you need your own build of the app: change
`RELEASE_SERVER` in `mobile/src/services/serverStore.ts`, use your own Firebase project and your
own store listing. See `mobile/README.md`.

## 7. Give people the address

Either tell them the host name to type, or give them a link:

```
coffeeshop://server/chat.example.org
```

Opening it on a phone with the app installed shows the app's "Choose a server" screen with your
address filled in. The person still has to check it and confirm; a link never switches anyone by
itself. The link is a custom scheme on purpose, so that it keeps working whatever happens to any
one website — which also means it is not clickable everywhere (some chat apps do not link
`coffeeshop://`). The host name always works.

## 8. Trivia questions

**No trivia questions are in this repository.** A new server starts with a small seed set, and
you fill the pool yourself with the import and generation scripts (`README.md` → "Trivia
content", and the commands in `CLAUDE.md`). The sources those scripts can pull from carry their
own licences; meeting them on your server is your responsibility.

## 9. Keeping it running

Backups, updates and monitoring are the same as for any instance of this stack:
[Hetzner Deployment](./06_hetzner_deployment.md) (B8, B9) and the pages under
`docs/05_operations/`.

The interface between the app and your server has a version number, `apiVersion`, in
`GET /api/server-info`. It rises only when a change would break an installed app. Stay on a
release whose `apiVersion` the current app understands: an app that meets a higher number refuses
the server and asks the person to update.
