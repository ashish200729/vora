# Production deployment

This Compose deployment is appropriate for a trusted single-operator installation on a dedicated host or VM. It is not a hardened hostile multi-tenant service: the API has no authentication and the runner controls a Docker daemon.

## Prerequisites

- Docker Engine with Compose v2
- Enough capacity for the default reservations (roughly 1.6 GiB total)
- A TLS/authenticating reverse proxy or private network access layer
- Durable backup storage for PostgreSQL and `vora_data`

## Configure

Copy `.env.example` to an uncommitted deployment environment file. At minimum set:

```bash
POSTGRES_PASSWORD="$(openssl rand -hex 24)"
VORA_INTERNAL_SERVICE_SECRET="$(openssl rand -hex 32)"
VORA_MASTER_KEY="$(openssl rand -base64 32)"
```

Use URL-safe PostgreSQL credentials because Compose constructs `DATABASE_URL`. Configure a provider in Customize and select its model per run, or set at least one worker provider key. Production runs fail closed when no model is configured.

`NEXT_PUBLIC_VORA_API_URL` is embedded during the web image build. It must be reachable from the operator's browser, not merely from the web container. Rebuild the web image when it changes. For same-origin browser requests, set it empty; Next.js forwards `/api/v1/*` to the build-time `VORA_SERVER_API_URL` (Compose defaults to `http://api:4000`).

## Validate and start

```bash
docker compose --env-file .env.production \
  -f docker/compose.yaml \
  -f docker/compose.production.yaml \
  config

docker compose --env-file .env.production \
  -f docker/compose.yaml \
  -f docker/compose.production.yaml \
  up -d --build
```

The one-shot `migrate` service takes a PostgreSQL advisory lock and must complete before API/worker startup. Check:

```bash
docker compose -f docker/compose.yaml -f docker/compose.production.yaml ps
curl --fail http://127.0.0.1:4000/health/ready
curl --fail http://127.0.0.1:4000/api/v1/system/status
docker compose -f docker/compose.yaml -f docker/compose.production.yaml \
  exec runner wget -qO- http://127.0.0.1:4310/health
```

The runner response must report `"mode":"docker"` in production. Runner startup and API readiness both fail closed if only the lower-isolation local-process mode is available.

## Exposure

Web and API bind to `127.0.0.1` by default. PostgreSQL, Redis, and runner have no host ports. Do not use `compose.postgres.yaml` in production; that overlay publishes database ports on host loopback for local development.

Put TLS and authentication at an ingress. If changing `VORA_BIND_ADDRESS`, understand that `0.0.0.0` exposes the unauthenticated API. Set `API_CORS_ORIGINS` to exact UI origins, but do not rely on CORS for authorization.

## Docker socket and operating systems

On Linux, set `DOCKER_GID` to the group ID of `/var/run/docker.sock` so the non-root runner process can connect. Socket access is still root-equivalent control of the daemon. Prefer a dedicated Docker host.

Docker Desktop on macOS and Windows runs Linux containers and the daemon in a VM. The mounted socket controls that VM, and bind mounts are mediated by Docker Desktop file sharing. This reduces direct host-kernel exposure compared with native Linux, but it is not a security boundary for data shared into the VM. Paths and socket group behavior differ; verify runner health rather than assuming parity.

The current runner launches sibling sandbox containers through the socket. It does not support Kubernetes, rootless Podman, remote artifact storage, or a daemonless sandbox backend.

## Persistence, backup, and upgrades

Named volumes:

- `postgres_data`: authoritative product database
- `redis_data`: durable queue state, not a substitute for PostgreSQL backup
- `vora_data`: attachments, workspaces, and artifacts

Back up PostgreSQL with `pg_dump` and snapshot/copy `vora_data` consistently. Test restores. Preserve `VORA_MASTER_KEY` separately; database backups containing encrypted secrets are unusable without it.

Before upgrades, back up, pull/build images, run the migration service, then restart. Migrations are forward operations; no automated rollback is provided.

## Resource and shutdown behavior

Compose defines CPU/memory defaults and log rotation. Confirm enforcement with `docker stats`, because behavior varies by Compose/engine version. API, worker, and runner handle SIGTERM; worker pauses new jobs and closes queues. PostgreSQL receives a 60-second grace period and application services 30 seconds.
