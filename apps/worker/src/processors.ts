import { mkdir, opendir, rm, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { GitClient } from '@vora/git';
import { indexRepository } from '@vora/repository-analysis';
import { UnrecoverableError, type Job } from 'bullmq';
import type {
  ArtifactProcessingJob,
  CleanupJob,
  EnvironmentBuildJob,
  RepositoryIndexingJob,
} from './queues.js';
import type { WorkerStore } from './store.js';

export function createRepositoryProcessor(store: WorkerStore, dataDirectory: string) {
  return async (job: Job<RepositoryIndexingJob>): Promise<{ fileCount: number }> => {
    const projectId = job.data.projectId;
    const repositoryIndexId = job.data.repositoryIndexId;
    if (!repositoryIndexId || !projectId) {
      throw new UnrecoverableError('repositoryIndexId and projectId are required');
    }

    let rootPath = job.data.rootPath;
    if (!rootPath) {
      const source = await store.getProjectSource(projectId);
      if (!source?.remoteUrl) {
        throw new UnrecoverableError('Project source remoteUrl is required for indexing');
      }
      if (source.type === 'local') {
        rootPath = source.remoteUrl;
      } else {
        const workspace = resolve(dataDirectory, 'index-workspaces', repositoryIndexId);
        await mkdir(workspace, { recursive: true });
        const git = new GitClient({ workspaceRoot: workspace });
        const repoPath = resolve(workspace, 'repo');
        const credentials = source.credentialSecretId
          ? {
              password: await store.decryptSecretValue(
                source.credentialSecretId,
                process.env.VORA_MASTER_KEY ?? '',
              ),
            }
          : undefined;
        await git.clone(source.remoteUrl, repoPath, {
          branch: source.defaultBranch ?? undefined,
          depth: 1,
          credentials: credentials?.password
            ? { username: 'x-access-token', password: credentials.password }
            : undefined,
        });
        rootPath = repoPath;
      }
    }

    await store.markRepositoryIndexStarted(repositoryIndexId);
    try {
      await job.updateProgress({ phase: 'walking', heartbeatAt: new Date().toISOString() });
      const index = await indexRepository(rootPath);
      await job.updateProgress({
        phase: 'persisting',
        fileCount: index.fileCount,
        heartbeatAt: new Date().toISOString(),
      });
      await store.completeRepositoryIndex(repositoryIndexId, projectId, index);
      return { fileCount: index.fileCount };
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Repository indexing failed';
      await store.failRepositoryIndex(repositoryIndexId, message);
      throw error;
    }
  };
}

export function createEnvironmentBuildProcessor(store: WorkerStore) {
  return async (job: Job<EnvironmentBuildJob>): Promise<void> => {
    if (!job.data.environmentBuildId) {
      throw new UnrecoverableError('environmentBuildId is required');
    }
    await store.setEnvironmentBuildStatus(job.data.environmentBuildId, 'running');
    await job.updateProgress({ heartbeatAt: new Date().toISOString() });
    await store.setEnvironmentBuildStatus(job.data.environmentBuildId, 'completed');
  };
}

export function createArtifactProcessor(store: WorkerStore) {
  return async (job: Job<ArtifactProcessingJob>): Promise<void> => {
    if (!job.data.artifactId) throw new UnrecoverableError('artifactId is required');
    await store.processArtifact(job.data.artifactId);
    await job.updateProgress({ heartbeatAt: new Date().toISOString() });
  };
}

export function createCleanupProcessor(store: WorkerStore, dataDirectory: string) {
  return async (job: Job<CleanupJob & { noop?: boolean }>): Promise<Record<string, number>> => {
    if (job.data && 'noop' in job.data && job.data.noop) {
      return { noop: 1 };
    }
    await job.updateProgress({ phase: 'database', heartbeatAt: new Date().toISOString() });
    const database = await store.cleanup();
    const orphanedWorkspaces = await removeExpiredDirectories(
      resolve(dataDirectory, 'workspaces'),
      24 * 60 * 60 * 1_000,
    );
    const expiredSandboxes = await removeExpiredDirectories(
      resolve(dataDirectory, 'runner', 'sandboxes'),
      24 * 60 * 60 * 1_000,
    );
    return { ...database, orphanedWorkspaces, expiredSandboxes };
  };
}

async function removeExpiredDirectories(root: string, maxAgeMs: number): Promise<number> {
  let entries;
  try {
    entries = await opendir(root);
  } catch (error) {
    if (isMissing(error)) return 0;
    throw error;
  }
  let removed = 0;
  for await (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const path = resolve(root, entry.name);
    const metadata = await stat(path);
    if (Date.now() - metadata.mtimeMs < maxAgeMs) continue;
    await rm(path, { recursive: true, force: true });
    removed += 1;
  }
  return removed;
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  );
}
