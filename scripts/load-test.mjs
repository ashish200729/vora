#!/usr/bin/env node
/**
 * Lightweight API load smoke for a running Vora stack.
 * Usage: node scripts/load-test.mjs [baseUrl]
 */
const baseUrl = process.argv[2] ?? 'http://127.0.0.1:4000';
const concurrency = Number(process.env.LOAD_CONCURRENCY ?? 50);
const rounds = Number(process.env.LOAD_ROUNDS ?? 20);

async function hit(path) {
  const started = performance.now();
  const response = await fetch(`${baseUrl}${path}`);
  const ms = performance.now() - started;
  return { ok: response.ok, status: response.status, ms };
}

async function main() {
  const live = await hit('/health/live');
  if (!live.ok) {
    console.error('API /health/live failed — start the stack first.');
    process.exit(1);
  }

  const results = [];
  for (let round = 0; round < rounds; round += 1) {
    const batch = await Promise.all(
      Array.from({ length: concurrency }, () =>
        hit('/api/v1/system/status').catch((error) => ({
          ok: false,
          status: 0,
          ms: 0,
          error: String(error),
        })),
      ),
    );
    results.push(...batch);
  }

  const ok = results.filter((result) => result.ok).length;
  const latencies = results.map((result) => result.ms).sort((a, b) => a - b);
  const p95 = latencies[Math.floor(latencies.length * 0.95)] ?? 0;
  console.log(
    JSON.stringify(
      {
        baseUrl,
        total: results.length,
        ok,
        failed: results.length - ok,
        p50Ms: latencies[Math.floor(latencies.length * 0.5)] ?? 0,
        p95Ms: p95,
      },
      null,
      2,
    ),
  );
  if (ok !== results.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
