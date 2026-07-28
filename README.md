# Vora

Vora is an open-source, self-hostable autonomous software-engineering agent.

The repository now includes a working control-plane API, PostgreSQL schema and migrations, BullMQ worker, persisted run lifecycle/events, model adapters, an agent loop with tools and verification, a Docker-backed runner, and a Next.js operator UI.

It is still an early trusted-operator system. The API has no product-user authentication or tenant isolation. GitHub uses a server-side OAuth flow; connections are verified and encrypted before repositories are imported. Runs fail closed when no model is configured; deterministic fake output is available only when explicitly enabled for smoke tests.

## Stack

- **Monorepo:** pnpm workspaces, Turborepo
- **Frontend:** Next.js, React, Tailwind CSS, shadcn/ui, TanStack Query, Zustand, Zod
- **Backend:** Fastify, Zod, Pino
- **Data:** PostgreSQL, Drizzle ORM, Redis, BullMQ; SQLite only for API smoke checks
- **Execution:** sandbox runner using Docker, with a lower-isolation local-process development fallback
- **Tooling:** TypeScript, Vitest, ESLint, Prettier, Docker Compose

## Implemented capabilities

- Projects, tasks (including no-repository explore/custom), messages, attachments, runs, SSE events, approvals, and artifacts
- Repository clone/copy into isolated workspaces, indexing/codebase APIs, and project environment records
- Durable outbox (`run.execution.requested` → BullMQ), queue retries, worker leases, reconciliation, and scheduled cleanup
- Provider resolution from encrypted secrets; OpenAI, Anthropic, Google, OpenAI-compatible, Ollama, and fake adapters
- Patch artifact generation; draft GitHub PR publish when credentials exist
- Manual and cron automation execution
- Docker sandbox creation, command/process execution, file transfer, and artifact collection
- Health/readiness, capability, OpenAPI, and CLI status/migration commands

## Honest limitations

- No product auth, billing, or multi-tenant orgs (by design)
- MCP plugins have registry management APIs, but are not exposed in the composer until runtime execution is connected
- Full browser Playwright tooling depends on sandbox image support
- macOS/Windows Docker Desktop isolation is weaker than Linux rootless Docker

## Installation

```bash
git clone <repo-url> vora
cd vora
cp .env.example .env
pnpm install
```

## Development

Prefer the helper — it creates `.env` if missing, starts Colima when needed, brings up PostgreSQL + Redis, migrates, then launches apps:

```bash
./scripts/dev.sh
# or
pnpm dev
```

If Docker isn’t running and Colima is installed, the script starts Colima automatically. When host ports `5432`/`6379` are already taken by another project, it picks free ports (e.g. `5433`/`6380`) and updates `.env`.

Use `./scripts/dev.sh --deps-only` for dependencies only, or `./scripts/dev.sh --no-deps` / `pnpm dev:apps` when Postgres/Redis are already running.

**Important:** product routes require PostgreSQL (`DATABASE_URL`). If `DATABASE_URL` is unset, the API falls back to SQLite for health checks only and returns `503 DATABASE_UNAVAILABLE` for projects/tasks/runs.

Direct `pnpm dev:apps` now loads the repo-root `.env` automatically via `@vora/config`.

Development endpoints:

- Web: `http://127.0.0.1:3000`
- API: `http://127.0.0.1:4000`
- Readiness: `http://127.0.0.1:4000/health/ready`
- OpenAPI UI: `http://127.0.0.1:4000/docs`

```bash
pnpm build          # Build all packages and apps
pnpm lint           # Lint all workspaces
pnpm typecheck      # Type-check all workspaces
pnpm test           # Run all tests
pnpm format         # Format with Prettier
pnpm format:check   # Check formatting
pnpm clean          # Remove build artifacts
```

### CLI

```bash
pnpm --filter @vora/cli build
node apps/cli/dist/index.js version
node apps/cli/dist/index.js status
DATABASE_URL='postgresql://...' node apps/cli/dist/index.js migrate
```

## Docker Compose

```bash
# Full local stack; PostgreSQL and Redis remain container-private
docker compose -f docker/compose.yaml up -d --build

# Publish PostgreSQL and Redis on host loopback for local tools
docker compose -f docker/compose.yaml -f docker/compose.postgres.yaml up -d

# Production requires explicit database and service secrets
docker compose --env-file .env.production \
  -f docker/compose.yaml -f docker/compose.production.yaml up -d --build
```

Production binds web/API to loopback and does not publish PostgreSQL, Redis, or runner. See [production deployment](docs/production-deployment.md) before exposing anything.

## Documentation

Start with the [documentation index](docs/README.md), especially [architecture](docs/architecture.md), [security](docs/security.md), [environment](docs/environment.md), and [API](docs/api.md).

## License

Open source — see LICENSE for details.
