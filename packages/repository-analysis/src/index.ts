import { createHash } from 'node:crypto';
import { opendir, readFile, stat } from 'node:fs/promises';
import { basename, extname, join, relative, resolve, sep } from 'node:path';

const DEFAULT_IGNORES = new Set([
  '.git',
  '.next',
  '.turbo',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'target',
]);

const LANGUAGES: Readonly<Record<string, string>> = {
  '.c': 'C',
  '.cc': 'C++',
  '.cpp': 'C++',
  '.css': 'CSS',
  '.go': 'Go',
  '.html': 'HTML',
  '.java': 'Java',
  '.js': 'JavaScript',
  '.jsx': 'JavaScript',
  '.json': 'JSON',
  '.kt': 'Kotlin',
  '.md': 'Markdown',
  '.php': 'PHP',
  '.py': 'Python',
  '.rb': 'Ruby',
  '.rs': 'Rust',
  '.scss': 'SCSS',
  '.sh': 'Shell',
  '.sql': 'SQL',
  '.svelte': 'Svelte',
  '.swift': 'Swift',
  '.toml': 'TOML',
  '.ts': 'TypeScript',
  '.tsx': 'TypeScript',
  '.vue': 'Vue',
  '.xml': 'XML',
  '.yaml': 'YAML',
  '.yml': 'YAML',
};

const MANIFEST_NAMES = new Set([
  'Cargo.toml',
  'Gemfile',
  'go.mod',
  'package.json',
  'pom.xml',
  'pyproject.toml',
  'requirements.txt',
]);

export interface RepositoryFileDto {
  path: string;
  language: string | null;
  contentHash: string;
  sizeBytes: number;
  lineCount: number | null;
  metadata: {
    manifest: boolean;
    scripts?: Record<string, string>;
  };
}

export interface RepositoryManifestDto {
  path: string;
  kind: string;
  scripts: Record<string, string>;
}

export interface RepositoryIndexDto {
  root: string;
  contentHash: string;
  fileCount: number;
  totalBytes: number;
  files: RepositoryFileDto[];
  manifests: RepositoryManifestDto[];
}

export interface IndexRepositoryOptions {
  maxFileBytes?: number;
  ignoreNames?: Iterable<string>;
  previousHashes?: ReadonlyMap<string, string>;
}

export interface IncrementalRepositoryIndex extends RepositoryIndexDto {
  changed: RepositoryFileDto[];
  unchangedPaths: string[];
  deletedPaths: string[];
}

export function detectLanguage(path: string): string | null {
  return LANGUAGES[extname(path).toLowerCase()] ?? null;
}

export async function indexRepository(
  rootDirectory: string,
  options: IndexRepositoryOptions = {},
): Promise<IncrementalRepositoryIndex> {
  const root = resolve(rootDirectory);
  const rootStat = await stat(root);
  if (!rootStat.isDirectory()) throw new Error(`Repository root is not a directory: ${root}`);

  const ignores = new Set([...DEFAULT_IGNORES, ...(options.ignoreNames ?? [])]);
  const maxFileBytes = options.maxFileBytes ?? 2 * 1024 * 1024;
  const files: RepositoryFileDto[] = [];
  const manifests: RepositoryManifestDto[] = [];

  await walk(root, root, ignores, maxFileBytes, files, manifests);
  files.sort((left, right) => left.path.localeCompare(right.path));
  manifests.sort((left, right) => left.path.localeCompare(right.path));

  const digest = createHash('sha256');
  let totalBytes = 0;
  const changed: RepositoryFileDto[] = [];
  const unchangedPaths: string[] = [];
  const seenPaths = new Set<string>();
  for (const file of files) {
    digest.update(file.path).update('\0').update(file.contentHash).update('\0');
    totalBytes += file.sizeBytes;
    seenPaths.add(file.path);
    if (options.previousHashes?.get(file.path) === file.contentHash) {
      unchangedPaths.push(file.path);
    } else {
      changed.push(file);
    }
  }

  const deletedPaths = [...(options.previousHashes?.keys() ?? [])]
    .filter((path) => !seenPaths.has(path))
    .sort();

  return {
    root,
    contentHash: digest.digest('hex'),
    fileCount: files.length,
    totalBytes,
    files,
    manifests,
    changed,
    unchangedPaths,
    deletedPaths,
  };
}

async function walk(
  root: string,
  directory: string,
  ignores: ReadonlySet<string>,
  maxFileBytes: number,
  files: RepositoryFileDto[],
  manifests: RepositoryManifestDto[],
): Promise<void> {
  const entries = [];
  for await (const entry of await opendir(directory)) entries.push(entry);
  entries.sort((left, right) => left.name.localeCompare(right.name));

  for (const entry of entries) {
    if (ignores.has(entry.name)) continue;
    const absolutePath = join(directory, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      await walk(root, absolutePath, ignores, maxFileBytes, files, manifests);
      continue;
    }
    if (!entry.isFile()) continue;

    const metadata = await stat(absolutePath);
    if (metadata.size > maxFileBytes) continue;
    const content = await readFile(absolutePath);
    if (isBinary(content)) continue;
    const path = normalizePath(relative(root, absolutePath));
    const manifest = MANIFEST_NAMES.has(basename(path));
    const scripts = manifest ? parseScripts(path, content) : undefined;
    files.push({
      path,
      language: detectLanguage(path),
      contentHash: createHash('sha256').update(content).digest('hex'),
      sizeBytes: content.length,
      lineCount: countLines(content),
      metadata: { manifest, ...(scripts === undefined ? {} : { scripts }) },
    });
    if (manifest) {
      manifests.push({
        path,
        kind: basename(path),
        scripts: scripts ?? {},
      });
    }
  }
}

function parseScripts(path: string, content: Buffer): Record<string, string> | undefined {
  if (basename(path) !== 'package.json') return undefined;
  try {
    const parsed: unknown = JSON.parse(content.toString('utf8'));
    if (!isRecord(parsed) || !isRecord(parsed.scripts)) return {};
    return Object.fromEntries(
      Object.entries(parsed.scripts).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string',
      ),
    );
  } catch {
    return {};
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBinary(content: Buffer): boolean {
  return content.subarray(0, 8_000).includes(0);
}

function countLines(content: Buffer): number {
  if (content.length === 0) return 0;
  let count = 1;
  for (const byte of content) if (byte === 10) count += 1;
  return count;
}

function normalizePath(path: string): string {
  return sep === '/' ? path : path.split(sep).join('/');
}
