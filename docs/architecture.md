# Architecture

Vora is a pnpm/Turborepo monorepo with four runtime services:

- `apps/web`: Next.js operator UI. Browser requests go to the API origin configured by `NEXT_PUBLIC_VORA_API_URL`.
- `apps/api`: Fastify REST API, validation, persistence, SSE run events, and control-plane operations.
- `apps/worker`: BullMQ consumers for runs, indexing, builds, artifacts, automations, cleanup, and the transactional outbox.
- `apps/runner`: internal HTTP service that creates command sandboxes through the Docker CLI, or falls back to lower-isolation local processes when Docker is unavailable.

PostgreSQL stores the product schema and durable run state. Redis carries BullMQ jobs. `DATA_DIR` stores attachments, workspaces, and runner artifacts. In Compose, API, worker, and runner share the `vora_data` volume.

## Request and run flow

1. The API creates a task/run and an outbox event in one PostgreSQL transaction.
2. The worker dispatches outbox events to BullMQ and acquires a database lease.
3. The run processor advances persisted lifecycle states and starts `AgentLoop`.
4. The worker asks the runner to create a sandbox using the internal service secret.
5. Agent events and checkpoints are persisted; clients can stream events with SSE.
6. Queue reconciliation repairs some database/queue drift after failures.

The current run processor creates an empty per-run workspace. It does not yet clone the selected project source into that workspace or publish a branch/PR, despite lifecycle state names such as `cloning` and `publishing`.

## Storage modes

The API can open SQLite when `DATABASE_URL` is absent, but the product schema and worker are PostgreSQL-first. SQLite is suitable only for API health checks and smoke tests. A functional multi-service deployment requires PostgreSQL.

## Networks and trust boundaries

Compose creates:

- `edge`: web and API connectivity.
- `backend`: an internal network for API, worker, runner, PostgreSQL, and Redis.

Only web and API are published, bound to loopback by default. The runner has no host port. PostgreSQL and Redis have no host ports unless the development-only `compose.postgres.yaml` overlay is used.

See [Security](security.md) for the current trust model and [Production deployment](production-deployment.md) for operational topology.
