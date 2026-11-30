# Domains, SSL, and Networking

## Custom Domain

The application is served at **`https://coffeeshop.chat`** (and `https://www.coffeeshop.chat`). The custom domain is configured in Replit's deployment settings and points to the Autoscale container.

The Replit platform handles TLS termination. The Node.js process receives plain HTTP on port 5000 and never directly handles SSL certificates.

---

## HTTPS Redirect

### How It Works

`server/index.ts` contains middleware that enforces HTTPS in production:

```ts
if (process.env.NODE_ENV === 'production' && process.env.DISABLE_HTTPS_REDIRECT !== 'true') {
  app.use((req, res, next) => {
    if (req.header('x-forwarded-proto') !== 'https') {
      res.redirect(301, `https://${req.header('host')}${req.url}`);
    } else {
      next();
    }
  });
}
```

The check inspects the `X-Forwarded-Proto` header set by the upstream proxy (Replit's load balancer). If the protocol is not `https`, a permanent (301) redirect is issued.

### Disabling the Redirect

Set `DISABLE_HTTPS_REDIRECT=true` if your reverse proxy already performs the redirect and you want to avoid a double redirect. This should not be necessary on the current Replit setup.

### HSTS

In addition to the application-level redirect, the server sets HTTP Strict Transport Security headers via Helmet:

```ts
hsts: {
  maxAge: 31536000,       // 1 year
  includeSubDomains: true,
  preload: true
}
```

This instructs compliant browsers to refuse plain HTTP connections to `coffeeshop.chat` and its subdomains for up to one year, even before the server issues a redirect.

---

## TRUST_PROXY

Because the Node.js process sits behind Replit's reverse proxy, Express must be told to trust forwarded headers:

```ts
app.set('trust proxy', 1);
```

This is set unconditionally in `server/index.ts` (not gated on an env var at the `app.set` call — the value is hardcoded to `1`). The corresponding environment variable `TRUST_PROXY=1` documents the intent for operators deploying elsewhere, where the equivalent framework call should be made.

Trust proxy enables:
- Accurate client IP addresses (used for rate limiting and IP pseudonymisation / GDPR compliance).
- Correct `req.protocol` (`https`) for the HTTPS redirect check.
- Correct `req.secure` flag.

---

## CORS

CORS is applied only to routes under `/api`. Static-file routes bypass CORS entirely.

### Allowed Origins

Origins are assembled at server startup from several sources (in `server/index.ts`):

1. `ALLOWED_ORIGINS` environment variable (comma-separated list).
2. Always-added development origins: `http://localhost:5000`, `http://127.0.0.1:5000`.
3. Replit-generated URLs, constructed from `REPL_SLUG` + `REPL_OWNER` env vars:
   - `https://<slug>.<owner>.repl.co`
   - `https://<slug>.<owner>.replit.app`
   - `https://<slug>.<owner>.replit.dev`
4. Hardcoded production deployment URL: `https://geo-whisper-monami.replit.app`
5. Hardcoded custom domain: `https://coffeeshop.chat`, `https://www.coffeeshop.chat`

The production `.env.production.example` sets:

```
ALLOWED_ORIGINS=https://coffeeshop.chat,https://www.coffeeshop.chat
```

### CORS Behaviour

| Condition | Behaviour |
|---|---|
| `NODE_ENV=development` | All origins (including absent `Origin` header) are allowed |
| Production, no `Origin` header | Allowed (same-origin browser requests omit `Origin`) |
| Production, `Origin` in whitelist | Allowed |
| Production, `Origin` not in whitelist | Rejected with a CORS error; the rejected origin is logged |

Allowed methods: `GET, POST, PUT, DELETE, PATCH`.
Allowed request headers: `Content-Type`, `Authorization`, `X-CSRF-Token`.
Exposed response headers: `X-CSRF-Token`.
Credentials (`cookies`) are allowed (`credentials: true`).

### Adding a New Origin

To permanently allow an additional origin, add it to the `ALLOWED_ORIGINS` env var (comma-separated, no spaces). For origins that should always be present regardless of environment configuration, add them to the hardcoded block in `server/index.ts` (lines around `runtimeOrigins.add`).

---

## WebSocket Networking

WebSocket connections upgrade from HTTP at the `/ws` path. The same Express `http.Server` instance handles the upgrade. No separate WebSocket port is used.

When deploying behind Nginx or another reverse proxy (non-Replit), the proxy must be configured to forward the `Upgrade` and `Connection` headers:

```nginx
location /ws {
    proxy_pass         http://localhost:5000;
    proxy_http_version 1.1;
    proxy_set_header   Upgrade    $http_upgrade;
    proxy_set_header   Connection "upgrade";
    proxy_set_header   X-Forwarded-Proto $scheme;
    proxy_read_timeout 86400;
}
```

---

## Security Headers Summary

Set by Helmet in `server/index.ts`:

| Header | Value |
|---|---|
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains; preload` |
| `Content-Security-Policy` | `default-src 'self'`; scripts from `googletagmanager.com`; images from `dicebear.com`, `data:`, `https:`; WebSocket (`wss:`, `ws:`) |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `X-Frame-Options` | `SAMEORIGIN` (via Helmet defaults) |
| `X-Content-Type-Options` | `nosniff` (via Helmet defaults) |
| `Cross-Origin-Embedder-Policy` | Disabled (`crossOriginEmbedderPolicy: false`) to allow third-party resources |
