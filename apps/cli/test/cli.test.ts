import { describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const cliPath = join(__dirname, '..', 'dist', 'index.js');

describe('vora CLI', () => {
  it('prints version', () => {
    const output = execSync(`node ${cliPath} --version`, { encoding: 'utf-8' });
    expect(output.trim()).toBe('0.0.0');
  });

  it('prints version with the version command', () => {
    const output = execSync(`node ${cliPath} version`, { encoding: 'utf-8' });
    expect(output.trim()).toBe('0.0.0');
  });

  it('prints help', () => {
    const output = execSync(`node ${cliPath} --help`, { encoding: 'utf-8' });
    expect(output).toContain('Vora');
    expect(output).toContain('autonomous software engineer');
  });
});
