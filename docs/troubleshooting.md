# Troubleshooting

## API is not ready

Inspect `/health/live` and `/health/ready`. Readiness requires PostgreSQL, Redis, and a reachable runner in the Compose topology. Production additionally requires the runner to report Docker mode.

```bash
docker compose -f docker/compose.yaml ps
docker compose -f docker/compose.yaml logs api postgres redis migrate
```

If migration failed, verify `DATABASE_URL`, password URL encoding, PostgreSQL health, and that the database package's `migrations` directory exists in the image.

## Worker exits during startup

The worker requires `DATABASE_URL`, `REDIS_URL`, `VORA_MASTER_KEY`, and `VORA_INTERNAL_SERVICE_SECRET`. The service secret needs at least 16 characters; the master key must decode to 32 bytes.

No model key is not a startup error, but a run fails with a configuration error until a provider model or worker environment key is selected. Deterministic fake output is used only when `VORA_USE_FAKE_MODEL=true`; check the startup log's `fakeModel` field.

## Runner reports local-process

The Docker CLI could not reach the daemon. In Compose:

- Confirm the socket exists at `DOCKER_SOCKET_PATH`.
- On Linux, set `DOCKER_GID` to the socket group ID.
- Confirm the runner image contains `docker` and `DOCKER_HOST` is correct.
- Inspect `docker compose ... logs runner`.

The runner refuses local-process fallback when `NODE_ENV=production`, and API readiness rejects an unsafe runner mode.

## Web says API unavailable

`NEXT_PUBLIC_VORA_API_URL` is compiled into the web bundle. It must be reachable from the browser. Rebuild after changing it. Ensure API CORS contains the exact web origin, including scheme and port.

If using same-origin browser requests, leave the public variable empty and set `VORA_SERVER_API_URL` to an API origin reachable by Next.js. Health and OpenAPI routes still need explicit reverse-proxy routing if exposed on the web origin.

## Local repositories are rejected

The canonical path must be within `DATA_DIR` or `VORA_ALLOWED_LOCAL_ROOTS`. In containers, host paths do not exist unless mounted. Mount only the required root into API/worker/runner consistently and configure its container path.

## Runs queue but do not do real work

Verify worker, Redis, runner, and outbox logs. Confirm the run selected an enabled provider model, or that the worker has a supported provider environment key. Development can intentionally force deterministic output with `VORA_USE_FAKE_MODEL=true`.

Project runs clone or copy their configured source into an isolated workspace. GitHub publication additionally requires a GitHub source and repository credential; otherwise Vora retains the patch artifact without creating a PR.

## Database/Redis ports are unavailable from the host

This is expected in the base/production topology. For local development only:

```bash
docker compose -f docker/compose.yaml -f docker/compose.postgres.yaml up -d postgres redis
```

That overlay publishes both services on `127.0.0.1`.

## CLI checks

```bash
vora version
vora status --api-url http://127.0.0.1:4000
DATABASE_URL='postgresql://...' vora migrate
```

`status` checks `/health/ready` with a five-second timeout. `migrate` supports PostgreSQL only.
