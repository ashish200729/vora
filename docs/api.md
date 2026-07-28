# API

The Fastify API defaults to `http://127.0.0.1:4000`. OpenAPI UI is available at `/docs`. JSON errors include `error.code`, `error.message`, optional details, and a request ID.

The API is currently unauthenticated. Keep it behind a trusted access layer.

## Health and system

- `GET /health`, `/health/live`, `/health/ready`
- `GET /api/v1/version`
- `GET /api/v1/system/status`
- `GET /api/v1/system/capabilities`

## Projects and codebase

- CRUD: `/api/v1/projects`
- `POST /api/v1/projects/discover` and `/validate`
- `POST /api/v1/projects/:id/index`
- Get/put/validate/build: `/api/v1/projects/:id/environment`
- Tree, files, content, search, symbols, knowledge: `/api/v1/projects/:id/codebase/*`

Local source operations are constrained by `VORA_ALLOWED_LOCAL_ROOTS`.

## GitHub integration

- Status/disconnect: `/api/v1/integrations/github`
- OAuth redirect/callback: `GET /api/v1/integrations/github/oauth/start|callback`
- Accessible repositories: `GET /api/v1/integrations/github/repositories`
- Verified import and initial indexing: `POST /api/v1/integrations/github/repositories/import`

Connection responses contain account metadata and OAuth configuration readiness only. The OAuth
credential and client secret are server-only and encrypted or environment-backed respectively.

## Tasks, messages, attachments, and runs

- CRUD/archive: `/api/v1/tasks`
- Messages and multipart attachments: `/api/v1/tasks/:id/messages|attachments`
- Create/list task runs: `/api/v1/tasks/:id/runs`
- Create/list/get runs: `/api/v1/runs`
- SSE events: `GET /api/v1/runs/:id/events`
- Actions: `cancel`, `retry`, `approve`, `reject`, and `publish`

Task/run creation accepts `Idempotency-Key` (maximum 255 characters). Conflicting reuse is rejected. SSE accepts `Last-Event-ID` and emits persisted events plus heartbeats.

## Providers, secrets, plugins, and automations

- Provider CRUD, test, and model refresh: `/api/v1/providers`
- Encrypted secret CRUD: `/api/v1/secrets` (responses expose metadata, not plaintext)
- Plugin CRUD/test and tool registration: `/api/v1/plugins`
- Automation CRUD/manual run/executions: `/api/v1/automations`

See the dedicated provider, plugin, and automation documents for runtime limitations.

## Artifacts

- `GET /api/v1/artifacts`
- `GET /api/v1/artifacts/:id`
- `POST /api/v1/internal/artifacts`

The internal artifact registration route requires the worker/runner service secret. It registers metadata and a storage URI; it does not upload artifact bytes.

## Limits

JSON bodies and individual multipart files use `API_BODY_LIMIT_BYTES` (10 MiB by default). Multipart requests allow up to 10 files and 20 fields. Task prompts/messages allow 250,000 characters. Run event reads return at most 500 records per poll.

No application authentication or general HTTP rate limiter is implemented. Concurrent run admission is limited by `VORA_RUN_CONCURRENCY` and `VORA_PROJECT_RUN_CONCURRENCY`.
