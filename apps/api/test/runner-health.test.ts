import { describe, expect, it, vi } from 'vitest';
import { probeRunner, runnerReadinessValue } from '../src/lib/runner-health.js';

describe('runner health', () => {
  it('reports an unconfigured runner without making a request', async () => {
    const fetchImplementation = vi.fn();

    await expect(probeRunner(undefined, 'development', fetchImplementation)).resolves.toEqual({
      status: 'not_configured',
    });
    expect(fetchImplementation).not.toHaveBeenCalled();
  });

  it('accepts a healthy Docker runner', async () => {
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, mode: 'docker', lowerIsolation: false }), {
        status: 200,
      }),
    );

    const health = await probeRunner('http://runner:4310/', 'production', fetchImplementation);

    expect(health).toEqual({ status: 'connected', mode: 'docker' });
    expect(runnerReadinessValue(health)).toBe('ok:docker');
    expect(fetchImplementation).toHaveBeenCalledWith(
      'http://runner:4310/health',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('rejects the lower-isolation fallback in production', async () => {
    const fetchImplementation = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ ok: true, mode: 'local-process' }), { status: 200 }),
      );

    await expect(
      probeRunner('http://runner:4310', 'production', fetchImplementation),
    ).resolves.toEqual({
      status: 'unsafe_mode',
      mode: 'local-process',
    });
  });

  it('treats malformed or failed responses as unavailable', async () => {
    const malformedFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ ok: true, mode: 'unknown' })));
    const failedFetch = vi.fn<typeof fetch>().mockRejectedValue(new Error('connection refused'));

    await expect(probeRunner('http://runner:4310', 'development', malformedFetch)).resolves.toEqual(
      { status: 'unavailable' },
    );
    await expect(probeRunner('http://runner:4310', 'development', failedFetch)).resolves.toEqual({
      status: 'unavailable',
    });
  });
});
