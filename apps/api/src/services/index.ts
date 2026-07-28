import type { DatabaseConnection } from '@vora/database';
import type { Env } from '../config/env.js';
import { ArtifactsService } from './artifacts.js';
import { AutomationsService } from './automations.js';
import { CodebaseService } from './codebase.js';
import { IndexingService } from './indexing.js';
import { GitHubService } from './github.js';
import { PluginsService } from './plugins.js';
import { ProjectsService } from './projects.js';
import { ProvidersService } from './providers.js';
import { RunsService } from './runs.js';
import { SecretsService } from './secrets.js';
import { TasksService } from './tasks.js';

export function createServices(database: DatabaseConnection, env: Env) {
  const projects = new ProjectsService(database, env.DATA_DIR, env.VORA_ALLOWED_LOCAL_ROOTS);
  return {
    projects,
    github: new GitHubService(database, projects, {
      masterKey: env.VORA_MASTER_KEY,
      apiBaseUrl: env.VORA_GITHUB_API_URL,
      webBaseUrl: env.VORA_GITHUB_WEB_URL,
      webUrl: env.VORA_WEB_URL,
      clientId: env.VORA_GITHUB_CLIENT_ID,
      clientSecret: env.VORA_GITHUB_CLIENT_SECRET,
      callbackUrl: env.VORA_GITHUB_OAUTH_CALLBACK_URL,
    }),
    codebase: new CodebaseService(database),
    tasks: new TasksService(database),
    runs: new RunsService(database, env.VORA_RUN_CONCURRENCY, env.VORA_PROJECT_RUN_CONCURRENCY),
    providers: new ProvidersService(
      database,
      env.VORA_MASTER_KEY,
      env.VORA_ALLOW_PRIVATE_PROVIDER_URLS,
    ),
    secrets: new SecretsService(database, env.VORA_MASTER_KEY),
    plugins: new PluginsService(database),
    automations: new AutomationsService(database),
    indexing: new IndexingService(database),
    artifacts: new ArtifactsService(database),
  };
}

export type Services = ReturnType<typeof createServices>;
