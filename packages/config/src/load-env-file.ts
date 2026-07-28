import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Loads KEY=VALUE pairs from a `.env` file into `process.env` without
 * overwriting values already present in the environment.
 */
export function loadEnvFile(filePath: string): boolean {
  if (!existsSync(filePath)) return false;

  const content = readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const cleaned = line.startsWith('export ') ? line.slice('export '.length) : line;
    const separator = cleaned.indexOf('=');
    if (separator <= 0) continue;

    const key = cleaned.slice(0, separator).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (process.env[key] !== undefined) continue;

    let value = cleaned.slice(separator + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }

  return true;
}

/**
 * Walks upward from `fromDir` (or this package) looking for a repo-root `.env`.
 */
export function loadRootEnv(fromDir = process.cwd()): string | null {
  let current = resolve(fromDir);
  for (let i = 0; i < 12; i += 1) {
    const candidate = resolve(current, '.env');
    if (existsSync(candidate) && loadEnvFile(candidate)) {
      normalizeRootRelativePaths(candidate);
      return candidate;
    }
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  // Fallback: packages/config → repo root
  const configDir = dirname(fileURLToPath(import.meta.url));
  const repoRootEnv = resolve(configDir, '../../../.env');
  if (existsSync(repoRootEnv) && loadEnvFile(repoRootEnv)) {
    normalizeRootRelativePaths(repoRootEnv);
    return repoRootEnv;
  }

  return null;
}

function normalizeRootRelativePaths(envFile: string): void {
  const root = dirname(envFile);
  const dataDirectory = process.env.DATA_DIR;
  if (dataDirectory && !isAbsolute(dataDirectory)) {
    process.env.DATA_DIR = resolve(root, dataDirectory);
  }

  const allowedRoots = process.env.VORA_ALLOWED_LOCAL_ROOTS;
  if (allowedRoots) {
    process.env.VORA_ALLOWED_LOCAL_ROOTS = allowedRoots
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean)
      .map((entry) => (isAbsolute(entry) ? entry : resolve(root, entry)))
      .join(',');
  }
}
