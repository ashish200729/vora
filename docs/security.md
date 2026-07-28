# Security

## Current trust model

Vora is currently a trusted-operator system. The public API has no user authentication, authorization, tenant isolation, or rate-limiting middleware. CORS restricts browser origins but is not an access-control mechanism. Do not expose the API directly to an untrusted network.

For production, keep web and API on loopback and put an authenticating, TLS-terminating reverse proxy or private access layer in front of them. Redis, PostgreSQL, and the runner must remain private.

## Secrets

Provider and named secret values are encrypted with AES-256-GCM. `VORA_MASTER_KEY` must decode to exactly 32 bytes. Losing it makes encrypted values unreadable; changing it without re-encrypting records does the same. Automated key rotation is not implemented.

Worker-to-runner calls use `VORA_INTERNAL_SERVICE_SECRET` with constant-time comparison. Use an independent random value of at least 16 characters. The runner health route is intentionally unauthenticated; all action routes require the secret.

Environment provider keys are available to the worker process. Avoid debug logs in production and protect Compose environment files and host process inspection.

GitHub uses the OAuth authorization-code flow; users never paste personal access tokens. The
callback state is signed, expires after ten minutes, and must match an HttpOnly, SameSite cookie.
The temporary callback code is excluded from Fastify's automatic request URL logs. Vora exchanges it
server-side, revalidates the GitHub identity, and encrypts the resulting OAuth credential in the
same secret store. The OAuth client secret remains API-only. Git clone and push receive credentials
through an ask-pass helper whose file contains only environment-variable references; credentials
are not written into remote URLs, command arguments, Git configuration, or the helper.

## Sandbox isolation

The runner prefers Docker and defaults sandbox networking to `none` for both `none` and `restricted` policies. Host allowlists in `allowedHosts` are currently descriptive; selective egress is not implemented. `unrestricted` explicitly permits the sandbox's default Docker networking.

Mounting the Docker socket gives the runner root-equivalent control of that Docker daemon. The runner container itself runs as `node`, but socket access remains a high-privilege boundary. Use a dedicated host/VM and do not treat this as hostile multi-tenant isolation.

In development, an unavailable Docker daemon permits a lower-isolation local child-process fallback. Those processes are path-scoped but not containerized, and resource/network limits are not enforced. Production runner startup refuses this fallback, and API readiness rejects a non-Docker runner.

Runner controls include path canonicalization, container-path allowlists (`/workspace` and `/tmp`), request authentication, command argument spawning without a shell, output truncation, timeouts, and an artifact byte limit.

## Local repositories and plugins

Local project discovery, validation, and creation are limited to `DATA_DIR` plus `VORA_ALLOWED_LOCAL_ROOTS`. Configure the narrowest roots and mount only those paths.

HTTP plugin tests make a server-side GET to the configured endpoint. This is an SSRF-capable administrative operation in the current trusted-operator model. Plugin execution is not yet connected to the agent runtime.

## HTTP hardening status

Implemented: request-size limits, multipart limits, Zod validation, request IDs, dependency readiness/liveness checks, CORS allowlist, baseline response security headers, and event-loop/heap pressure checks.

Not implemented: product-user authentication and authorization, general-purpose CSRF middleware,
application rate limiting, TLS, a full content-security policy, audit-log APIs, and tenant
boundaries. The GitHub OAuth callback has its own state and cookie CSRF protection. Supply the
remaining controls at the ingress where possible and do not overstate the current security posture.
