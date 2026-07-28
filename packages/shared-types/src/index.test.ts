import { describe, expect, it } from 'vitest';
import type { PaginatedResponse } from './index.js';

describe('shared-types', () => {
  it('exports PaginatedResponse shape', () => {
    const response: PaginatedResponse<string> = {
      items: ['a', 'b'],
      total: 2,
      page: 1,
      pageSize: 10,
    };

    expect(response.items).toHaveLength(2);
    expect(response.total).toBe(2);
  });
});
