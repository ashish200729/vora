export interface RunnerHealth {
  status: 'connected' | 'not_configured' | 'unavailable' | 'unsafe_mode';
  mode?: 'docker' | 'local-process';
}

interface RunnerHealthPayload {
  ok?: unknown;
  mode?: unknown;
}

export async function probeRunner(
  runnerUrl: string | undefined,
  nodeEnv: string,
  fetchImplementation: typeof fetch = fetch,
): Promise<RunnerHealth> {
  if (!runnerUrl) {
    return { status: 'not_configured' };
  }

  try {
    const response = await fetchImplementation(`${runnerUrl.replace(/\/+$/, '')}/health`, {
      signal: AbortSignal.timeout(2_000),
    });
    if (!response.ok) {
      return { status: 'unavailable' };
    }

    const payload = (await response.json()) as RunnerHealthPayload;
    if (payload.ok !== true || (payload.mode !== 'docker' && payload.mode !== 'local-process')) {
      return { status: 'unavailable' };
    }
    if (nodeEnv === 'production' && payload.mode !== 'docker') {
      return { status: 'unsafe_mode', mode: payload.mode };
    }
    return { status: 'connected', mode: payload.mode };
  } catch {
    return { status: 'unavailable' };
  }
}

export function runnerReadinessValue(health: RunnerHealth): string {
  if (health.status === 'connected') {
    return `ok:${health.mode}`;
  }
  return health.status;
}
