import { describe, expect, it } from 'vitest';
import { isPostgresDatabaseUrl, resolveDatabaseConfig } from './config.js';

describe('resolveDatabaseConfig', () => {
  it('defaults to sqlite when DATABASE_URL is unset', () => {
    const config = resolveDatabaseConfig({ dataDir: './data' });

    expect(config).toEqual({
      driver: 'sqlite',
      path: 'data/vora.db',
    });
  });

  it('uses sqlite when DATABASE_URL is empty', () => {
    const config = resolveDatabaseConfig({ databaseUrl: '', dataDir: '/tmp/vora' });

    expect(config).toEqual({
      driver: 'sqlite',
      path: '/tmp/vora/vora.db',
    });
  });

  it('uses postgres when DATABASE_URL is a postgres connection string', () => {
    const url = 'postgresql://postgres:postgres@localhost:5432/vora';
    const config = resolveDatabaseConfig({ databaseUrl: url });

    expect(config).toEqual({
      driver: 'postgres',
      url,
    });
  });

  it('accepts postgres:// scheme', () => {
    const url = 'postgres://postgres:postgres@localhost:5432/vora';
    const config = resolveDatabaseConfig({ databaseUrl: url });

    expect(config.driver).toBe('postgres');
    expect(config.url).toBe(url);
  });
});

describe('isPostgresDatabaseUrl', () => {
  it('detects postgres urls', () => {
    expect(isPostgresDatabaseUrl('postgresql://localhost/vora')).toBe(true);
    expect(isPostgresDatabaseUrl('postgres://localhost/vora')).toBe(true);
    expect(isPostgresDatabaseUrl('sqlite://data/vora.db')).toBe(false);
  });
});
