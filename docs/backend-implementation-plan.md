# Vora Backend Implementation Plan

## Current state (inspected)

The monorepo is a foundation scaffold:

| Area                                                   | Status                                    |
| ------------------------------------------------------ | ----------------------------------------- |
| Tooling (pnpm, turbo, eslint, prettier)                | Working                                   |
| Web UI (chat home, customize, settings shell, sidebar) | UI complete; mock data only               |
| API                                                    | Fastify shell + `/health` only            |
| Worker / Runner                                        | Placeholders                              |
| Database                                               | Dual SQLite/Postgres client; empty schema |
| Packages                                               | Contracts/stubs only                      |

## Goals

Implement the full self-hosted agent backend and wire the existing UI without redesigning it. No product auth, billing, or multi-tenant orgs. Localhost-bound by default; Postgres + Redis required for production features.

## Architecture

```text
Browser → Web (Next.js) → API (Fastify :4000)
                              ├─ PostgreSQL (Drizzle)
                              ├─ Redis / BullMQ (outbox → queues)
                              └─ Runner protocol → Runner daemon → rootless Docker sandboxes
Worker consumes queues and drives agent-core + tools + model-providers + git.
```

## Package responsibilities

1. **`@vora/shared-types`** — domain enums, DTOs, cursor pagination, error codes, run states
2. **`@vora/event-protocol`** — discriminated Zod event unions for SSE/persistence
3. **`@vora/config`** — extended env schemas (limits, keys, runner URL)
4. **`@vora/database`** — full schema, migrations, migrate lock, outbox helpers, seed
5. **`@vora/model-providers`** — OpenAI, Anthropic, Google, OpenAI-compatible, Ollama, Fake
6. **`@vora/git`** — native git CLI wrapper, path safety, branch naming, PR client interface
7. **`@vora/sandbox`** — runner protocol types + client
8. **`@vora/agent-tools`** — typed tools with permission categories
9. **`@vora/agent-core`** — custom loop, checkpoints, verification, risk, evidence
10. **`packages/repository-analysis`** — indexing, tree-sitter/rg, knowledge (new)

## Apps

1. **API** — `/api/v1/*`, SSE, multipart, OpenAPI from Zod, idempotency, internal service secret
2. **Worker** — queues: run-execution, repository-indexing, environment-builds, artifact-processing, automation-scheduler, outbox-dispatch, cleanup
3. **Runner** — HTTP/internal protocol; Docker sandbox ops; no socket to API
4. **Web** — TanStack Query API client; replace mocks; add missing routes (tasks, codebase, automations, sessions)
5. **CLI** — status, migrate, project add helpers

## Implementation order

1. Shared types + event schemas
2. Database schema + migrations + secrets crypto
3. Providers + projects + indexing services
4. Tasks / messages / runs + outbox
5. Runner protocol + Docker sandbox
6. Model adapters + agent tools + agent loop
7. Verification, evidence, GitHub PR publishing
8. Plugins + automations
9. Frontend wiring
10. Observability, docs, tests, compose hardening

## Security defaults

- Bind API/web to `127.0.0.1` by default
- Postgres/Redis/runner on internal networks in production compose
- AES-256-GCM secrets with `VORA_MASTER_KEY`
- Path traversal guards; no Docker socket in sandboxes
- Permission enforcement by task mode (not prompt-only)

## Database note

Production requires PostgreSQL. SQLite remains available for smoke/health in development but full product migrations target Postgres. Compose defaults include Postgres.

## Non-goals

- Copying Ara proprietary code/branding
- User accounts / Clerk / Auth.js
- Kubernetes / Temporal / LangChain core
- Redesigning the existing UI

## Immediate next step

Implement packages and apps per this plan without stopping after documentation.
