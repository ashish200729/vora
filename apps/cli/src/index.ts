#!/usr/bin/env node
import { Command } from 'commander';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf-8'));

const program = new Command();

program
  .name('vora')
  .description('Vora — open-source autonomous software engineer')
  .version(pkg.version);

program
  .command('version')
  .description('Print the Vora CLI version')
  .action(() => console.log(pkg.version));

program
  .command('migrate')
  .description('Apply PostgreSQL database migrations')
  .option('--database-url <url>', 'PostgreSQL URL (defaults to DATABASE_URL)')
  .action(async (options: { databaseUrl?: string }) => {
    const { runMigrations } = await import('@vora/database');
    await runMigrations({ databaseUrl: options.databaseUrl });
    console.log('Database migrations completed.');
  });

program
  .command('status')
  .description('Check Vora API readiness')
  .option(
    '--api-url <url>',
    'Vora API base URL',
    process.env.VORA_API_URL ?? 'http://127.0.0.1:4000',
  )
  .action(async (options: { apiUrl: string }) => {
    const baseUrl = options.apiUrl.replace(/\/+$/, '');
    const response = await fetch(`${baseUrl}/health/ready`, {
      signal: AbortSignal.timeout(5_000),
    });
    const body = await response.text();
    if (!response.ok) {
      throw new Error(`Vora API is not ready (${response.status}): ${body}`);
    }
    console.log(body);
  });

program.parseAsync().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
