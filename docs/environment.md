# Environment

`.env.example` is the canonical variable inventory. Zod validates API and worker values at startup; runner variables are parsed in its entrypoint. Compose also consumes publication, database, resource, and Docker-socket variables.

## Core

- `NODE_ENV`: `development`, `test`, or `production`.
- `LOG_LEVEL`: `fatal`, `error`, `warn`, `info`, `debug`, or `trace`.
- `WEB_PORT`, `API_HOST`, `API_PORT`: service listeners.
- `NEXT_PUBLIC_VORA_API_URL`: browser-visible API origin, embedded when the web app is built.
- `VORA_SERVER_API_URL`: server-side Next.js rewrite target for relative API requests.
- `VORA_API_URL`: CLI `status` default.
- `API_BODY_LIMIT_BYTES`: JSON and per-file multipart limit. Multipart also allows at most 10 files and 20 fields.
- `API_CORS_ORIGINS`: comma-separated exact browser origins.

## Data and internal services

- `DATABASE_URL`: PostgreSQL URL. Required by the worker and migration command.
- `DATA_DIR`: SQLite smoke-test database, attachments, workspaces, and runner artifacts.
- `REDIS_URL`: BullMQ/optional API readiness dependency.
- `VORA_MASTER_KEY`: 32 decoded bytes for stored secrets.
- `VORA_INTERNAL_SERVICE_SECRET`: worker/runner shared secret, minimum 16 characters.
- `VORA_ALLOWED_LOCAL_ROOTS`: comma-separated local repository roots; `DATA_DIR` is always included.
- `VORA_RUNNER_URL`, `VORA_RUNNER_HOST`, `VORA_RUNNER_PORT`: runner connectivity.
- `VORA_SANDBOX_IMAGE`: default sandbox image.
- `DOCKER_HOST`, `DOCKER_SOCKET_PATH`, `DOCKER_GID`: runner Docker-daemon access in Compose.

## Limits and scheduling

- `VORA_RUN_CONCURRENCY`, `VORA_PROJECT_RUN_CONCURRENCY`: API admission limits; the worker also uses the global value for its run queue.
- `VORA_INDEX_CONCURRENCY`, `VORA_BUILD_CONCURRENCY`, `VORA_ARTIFACT_CONCURRENCY`: worker queue concurrency.
- `VORA_WORKER_ID`, `VORA_LEASE_SECONDS`: database lease identity and duration.
- `VORA_OUTBOX_POLL_MS`, `VORA_RECONCILE_MS`: outbox/reconciliation cadence.
- `VORA_RUN_MAX_WALL_CLOCK_MS`, `VORA_MODEL_TIMEOUT_MS`, `VORA_TOOL_TIMEOUT_MS`: agent limits.
- `VORA_RUNNER_MAX_OUTPUT_BYTES`: returned stdout/stderr cap.
- `VORA_RUNNER_DEFAULT_TIMEOUT_MS`: runner command default.
- `VORA_ARTIFACT_MAX_BYTES`: maximum collected runner artifact file.

## Models

`VORA_USE_FAKE_MODEL` forces deterministic development output. The worker otherwise selects the first configured key in this order: OpenAI, Anthropic, Google. Corresponding model variables are `OPENAI_MODEL`, `ANTHROPIC_MODEL`, and `GOOGLE_MODEL`.

If no model or environment key is configured, runs fail with a configuration error. Set `VORA_USE_FAKE_MODEL=true` only for a deliberate deterministic smoke test; Vora never silently substitutes fake output for a real agent run.

## Compose-only settings

`POSTGRES_*`, published-port variables, `VORA_BIND_ADDRESS`, resource limit/reservation variables, and log rotation variables are documented inline in `.env.example`. Production interpolation requires `POSTGRES_PASSWORD`, `VORA_MASTER_KEY`, and `VORA_INTERNAL_SERVICE_SECRET`.

Do not put production credentials in a committed `.env`. Use a root-readable deployment environment file or a secret-management system. Compose environment variables are not Docker secrets.
