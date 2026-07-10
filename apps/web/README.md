# AccessForge web control center

The Next.js control center uses a same-origin backend-for-frontend proxy. Upstream API bearer credentials stay on the server, and every console page and API route is protected by a short-lived signed session.

## Console authentication

Generate two independent high-entropy values. Do not reuse the upstream API bearer token:

```bash
openssl rand -base64 32 # ACCESSFORGE_CONSOLE_ACCESS_TOKEN
openssl rand -base64 32 # ACCESSFORGE_SESSION_SECRET
```

Set these server-only variables:

| Variable | Meaning |
| --- | --- |
| `ACCESSFORGE_ENVIRONMENT` | `production`, `development`, or `test`; production is fail-closed and cannot disable auth |
| `ACCESSFORGE_CONSOLE_ACCESS_TOKEN` | Operator-issued login token, at least 32 UTF-8 bytes |
| `ACCESSFORGE_SESSION_SECRET` | Independent HMAC-SHA-256 signing secret, at least 32 UTF-8 bytes |
| `ACCESSFORGE_SESSION_TTL_SECONDS` | Session lifetime from 300 to 28800 seconds; default 3600 |
| `ACCESSFORGE_AUTH_DISABLED` | Explicit local/test escape hatch; `true` is rejected in production |

The login endpoint compares the submitted token on the server and exchanges it for a signed `reviewer` session. In production, the session uses a `Secure`, `HttpOnly`, `SameSite=Strict`, host-only cookie. A separate readable host-only CSRF cookie is cryptographically bound to the session; state-changing requests must echo it in `X-AccessForge-CSRF` and pass the same-origin check. The same-origin API proxy performs its own session and CSRF checks even though `proxy.ts` protects the full application. GET and HEAD proxy requests still require a valid session.

For an intentionally unauthenticated local demo, set both:

```dotenv
ACCESSFORGE_ENVIRONMENT=development
ACCESSFORGE_AUTH_DISABLED=true
```

Leaving the token or secret blank does not disable authentication. It locks protected routes and exposes only the sign-in screen with a configuration error. `NODE_ENV` is used only as a fallback when `ACCESSFORGE_ENVIRONMENT` is absent, so a production-optimized Next.js build can still run in an explicitly declared local development topology.

## Verification

From the repository root:

```bash
pnpm --filter @accessforge/web lint
pnpm --filter @accessforge/web typecheck
pnpm --filter @accessforge/web test
pnpm --filter @accessforge/web build
```
