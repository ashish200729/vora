import { afterEach, describe, expect, it, vi } from 'vitest';

import { apiRequest } from './client';

describe('apiRequest', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('parses the structured API error response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: {
              code: 'PROJECT_REQUIRED',
              message: 'Select a project',
              details: { field: 'projectId' },
            },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );

    await expect(apiRequest('/api/v1/tasks')).rejects.toEqual(
      expect.objectContaining({
        status: 400,
        code: 'PROJECT_REQUIRED',
        message: 'Select a project',
        details: { field: 'projectId' },
      }),
    );
  });

  it('normalizes an unreachable backend', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    await expect(apiRequest('/api/v1/projects')).rejects.toEqual(
      expect.objectContaining({
        status: 0,
        code: 'API_UNREACHABLE',
      }),
    );
  });
});
