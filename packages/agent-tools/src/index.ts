import { constants } from 'node:fs';
import {
  access,
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { z, type ZodType } from 'zod';
import {
  TASK_MODE_PERMISSIONS,
  type TaskMode,
  type ToolPermissionCategory,
} from '@vora/shared-types';
import type {
  Command,
  CommandResult,
  ProcessHandle,
  ProcessOutput,
  SandboxManager,
} from '@vora/sandbox';
import type { GitClient } from '@vora/git';

export interface AgentTool<TInput = unknown, TOutput = unknown> {
  name: string;
  description: string;
  permission: ToolPermissionCategory;
  inputSchema: ZodType<TInput>;
  outputSchema: ZodType<TOutput>;
  defaultTimeoutMs: number;
  mutatesState: boolean;
  mayRequireApproval: boolean;
  execute(input: TInput): Promise<TOutput>;
}

export interface AgentToolRegistry {
  register<TInput, TOutput>(tool: AgentTool<TInput, TOutput>): void;
  get(name: string): AgentTool | undefined;
  list(): AgentTool[];
  execute(name: string, input: unknown): Promise<unknown>;
}

export class AgentToolError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'NOT_FOUND'
      | 'PATH_TRAVERSAL'
      | 'PERMISSION_DENIED'
      | 'VALIDATION_ERROR'
      | 'DOCKER_UNAVAILABLE' = 'VALIDATION_ERROR',
  ) {
    super(message);
    this.name = 'AgentToolError';
  }
}

export function createAgentToolRegistry(): AgentToolRegistry {
  const tools = new Map<string, AgentTool>();
  return {
    register<TInput, TOutput>(tool: AgentTool<TInput, TOutput>) {
      if (tools.has(tool.name)) {
        throw new AgentToolError(`Tool already registered: ${tool.name}`, 'VALIDATION_ERROR');
      }
      tools.set(tool.name, tool as AgentTool);
    },
    get(name) {
      return tools.get(name);
    },
    list() {
      return [...tools.values()];
    },
    async execute(name, input) {
      const tool = tools.get(name);
      if (!tool) throw new AgentToolError(`Unknown tool: ${name}`, 'NOT_FOUND');
      const parsedInput = tool.inputSchema.parse(input);
      const result = await tool.execute(parsedInput);
      return tool.outputSchema.parse(result);
    },
  };
}

export interface BrowserToolAdapter {
  openPage(url: string): Promise<unknown>;
  click(selector: string): Promise<unknown>;
  type(selector: string, text: string): Promise<unknown>;
  takeScreenshot(path?: string): Promise<unknown>;
}

export interface AgentToolContext {
  workspaceRoot: string;
  taskMode: TaskMode;
  sandbox?: SandboxManager;
  sandboxId?: string;
  git?: GitClient;
  browser?: BrowserToolAdapter;
}

export function assertToolPermission(
  taskMode: TaskMode,
  permission: ToolPermissionCategory,
  mutatesState: boolean,
): void {
  const policy = TASK_MODE_PERMISSIONS[taskMode];
  let allowed = true;
  if (permission === 'write') allowed = policy.allowWrite;
  else if (permission === 'command' || permission === 'verification') {
    allowed = policy.allowCommands;
  } else if (permission === 'git' && mutatesState) {
    allowed = policy.allowGitMutations;
  } else if (permission === 'browser') {
    allowed = policy.allowBrowser;
  } else if (permission === 'plugin') {
    allowed = taskMode === 'custom';
  }
  if (!allowed) {
    throw new AgentToolError(
      `${permission} tools are not permitted in ${taskMode} mode`,
      'PERMISSION_DENIED',
    );
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function isInside(root: string, candidate: string): boolean {
  const value = relative(root, candidate);
  return value === '' || (value !== '..' && !value.startsWith(`..${sep}`) && !isAbsolute(value));
}

/** Validates existing paths and the nearest existing ancestor for new paths. */
export async function validateAgentPath(workspaceRoot: string, candidate: string): Promise<string> {
  const root = await realpath(resolve(workspaceRoot));
  const requested = resolve(root, candidate);
  if (!isInside(root, requested)) {
    throw new AgentToolError(`Path escapes workspace: ${candidate}`, 'PATH_TRAVERSAL');
  }
  let existing = requested;
  const suffix: string[] = [];
  while (!(await pathExists(existing))) {
    const parent = dirname(existing);
    if (parent === existing) {
      throw new AgentToolError(`Cannot resolve path: ${candidate}`, 'PATH_TRAVERSAL');
    }
    suffix.unshift(basename(existing));
    existing = parent;
  }
  const canonical = join(await realpath(existing), ...suffix);
  if (!isInside(root, canonical)) {
    throw new AgentToolError(`Path resolves outside workspace: ${candidate}`, 'PATH_TRAVERSAL');
  }
  return canonical;
}

async function atomicWrite(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
  const file = await open(temporary, 'wx', 0o600);
  try {
    await file.writeFile(content, 'utf8');
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(temporary, path);
}

const pathSchema = z.string().min(1);
const emptySchema = z.object({}).strict();
const textResultSchema = z.object({ content: z.string() });
const mutationResultSchema = z.object({ path: z.string(), success: z.boolean() });
const unknownResultSchema = z.unknown();

interface ToolDefinition<TInput, TOutput> {
  name: string;
  description: string;
  permission: ToolPermissionCategory;
  inputSchema: ZodType<TInput>;
  outputSchema: ZodType<TOutput>;
  defaultTimeoutMs?: number;
  mutatesState?: boolean;
  mayRequireApproval?: boolean;
  execute(input: TInput): Promise<TOutput>;
}

function defineTool<TInput, TOutput>(
  ctx: AgentToolContext,
  definition: ToolDefinition<TInput, TOutput>,
): AgentTool<TInput, TOutput> {
  return {
    ...definition,
    defaultTimeoutMs: definition.defaultTimeoutMs ?? 30_000,
    mutatesState: definition.mutatesState ?? false,
    mayRequireApproval: definition.mayRequireApproval ?? false,
    async execute(input) {
      assertToolPermission(ctx.taskMode, definition.permission, definition.mutatesState ?? false);
      return definition.execute(definition.inputSchema.parse(input));
    },
  };
}

async function walkFiles(root: string, start: string): Promise<string[]> {
  const files: string[] = [];
  const pending = [start];
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current) continue;
    const metadata = await lstat(current);
    if (metadata.isSymbolicLink()) {
      await validateAgentPath(root, current);
    }
    if (metadata.isDirectory()) {
      if (['.git', 'node_modules', 'dist', '.turbo'].includes(basename(current))) continue;
      const entries = await readdir(current);
      pending.push(...entries.map((entry) => join(current, entry)));
    } else if (metadata.isFile()) {
      files.push(current);
    }
  }
  return files;
}

function wildcardRegex(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const doubleStar = '__VORA_DOUBLE_STAR__';
  return new RegExp(
    `^${escaped.replace(/\*\*/g, doubleStar).replace(/\*/g, '[^/]*').replaceAll(doubleStar, '.*').replace(/\?/g, '.')}$$`,
  );
}

function requireSandbox(ctx: AgentToolContext): { sandbox: SandboxManager; id: string } {
  if (!ctx.sandbox || !ctx.sandboxId) {
    throw new AgentToolError('A sandbox is required for this tool', 'DOCKER_UNAVAILABLE');
  }
  return { sandbox: ctx.sandbox, id: ctx.sandboxId };
}

function requireGit(ctx: AgentToolContext): GitClient {
  if (!ctx.git) throw new AgentToolError('Git context is unavailable', 'VALIDATION_ERROR');
  return ctx.git;
}

const commandSchema = z.object({
  executable: z.string().min(1),
  args: z.array(z.string()).default([]),
  cwd: z.string().optional(),
  env: z.record(z.string()).optional(),
  stdin: z.string().optional(),
  timeoutMs: z.number().int().positive().optional(),
});

function commandTool(
  ctx: AgentToolContext,
  name: string,
  description: string,
  commandFor: (input: Record<string, unknown>) => Command,
  inputSchema: ZodType<Record<string, unknown>> = emptySchema,
  permission: ToolPermissionCategory = 'command',
): AgentTool {
  return defineTool(ctx, {
    name,
    description,
    permission,
    inputSchema,
    outputSchema: unknownResultSchema,
    mutatesState: false,
    mayRequireApproval: true,
    async execute(input) {
      const { sandbox, id } = requireSandbox(ctx);
      return sandbox.execCommand(id, commandFor(input));
    },
  });
}

export function createDefaultToolset(ctx: AgentToolContext): AgentToolRegistry {
  const registry = createAgentToolRegistry();
  const register = <I, O>(tool: AgentTool<I, O>) => registry.register(tool);

  register(
    defineTool(ctx, {
      name: 'list_files',
      description: 'List files below a workspace directory.',
      permission: 'read',
      inputSchema: z.object({ path: z.string().default('.') }),
      outputSchema: z.object({ files: z.array(z.string()) }),
      async execute(input) {
        const root = await realpath(ctx.workspaceRoot);
        const path = await validateAgentPath(root, input.path ?? '.');
        const files = await walkFiles(root, path);
        return { files: files.map((file) => relative(root, file)).sort() };
      },
    }),
  );
  register(
    defineTool(ctx, {
      name: 'read_file',
      description: 'Read a UTF-8 file.',
      permission: 'read',
      inputSchema: z.object({ path: pathSchema }),
      outputSchema: textResultSchema,
      async execute({ path }) {
        return {
          content: await readFile(await validateAgentPath(ctx.workspaceRoot, path), 'utf8'),
        };
      },
    }),
  );
  register(
    defineTool(ctx, {
      name: 'read_file_range',
      description: 'Read an inclusive line range from a file.',
      permission: 'read',
      inputSchema: z.object({
        path: pathSchema,
        startLine: z.number().int().min(1),
        endLine: z.number().int().min(1),
      }),
      outputSchema: textResultSchema,
      async execute({ path, startLine, endLine }) {
        if (endLine < startLine) throw new AgentToolError('Invalid line range');
        const content = await readFile(await validateAgentPath(ctx.workspaceRoot, path), 'utf8');
        return {
          content: content
            .split('\n')
            .slice(startLine - 1, endLine)
            .join('\n'),
        };
      },
    }),
  );
  register(
    defineTool(ctx, {
      name: 'search_text',
      description: 'Search text across workspace files.',
      permission: 'read',
      inputSchema: z.object({
        query: z.string().min(1),
        path: z.string().default('.'),
        caseSensitive: z.boolean().default(true),
        maxResults: z.number().int().positive().max(1000).default(100),
      }),
      outputSchema: z.object({
        matches: z.array(z.object({ path: z.string(), line: z.number(), text: z.string() })),
      }),
      async execute(input) {
        const root = await realpath(ctx.workspaceRoot);
        const files = await walkFiles(root, await validateAgentPath(root, input.path ?? '.'));
        const needle = (input.caseSensitive ?? true) ? input.query : input.query.toLowerCase();
        const matches: Array<{ path: string; line: number; text: string }> = [];
        for (const file of files) {
          let content: string;
          try {
            content = await readFile(file, 'utf8');
          } catch {
            continue;
          }
          for (const [index, line] of content.split('\n').entries()) {
            const haystack = (input.caseSensitive ?? true) ? line : line.toLowerCase();
            if (haystack.includes(needle)) {
              matches.push({ path: relative(root, file), line: index + 1, text: line });
              if (matches.length >= (input.maxResults ?? 100)) return { matches };
            }
          }
        }
        return { matches };
      },
    }),
  );
  register(
    defineTool(ctx, {
      name: 'search_files',
      description: 'Find workspace files matching a glob-like pattern.',
      permission: 'read',
      inputSchema: z.object({ pattern: z.string().min(1), path: z.string().default('.') }),
      outputSchema: z.object({ files: z.array(z.string()) }),
      async execute(input) {
        const root = await realpath(ctx.workspaceRoot);
        const files = await walkFiles(root, await validateAgentPath(root, input.path ?? '.'));
        const matcher = wildcardRegex(input.pattern);
        return {
          files: files.map((file) => relative(root, file)).filter((file) => matcher.test(file)),
        };
      },
    }),
  );
  for (const [name, description] of [
    ['find_symbol', 'Find likely symbol declarations.'],
    ['find_references', 'Find textual references to a symbol.'],
  ] as const) {
    register(
      defineTool(ctx, {
        name,
        description,
        permission: 'read',
        inputSchema: z.object({ symbol: z.string().min(1), path: z.string().default('.') }),
        outputSchema: z.object({
          matches: z.array(z.object({ path: z.string(), line: z.number(), text: z.string() })),
        }),
        async execute({ symbol, path }) {
          const root = await realpath(ctx.workspaceRoot);
          const files = await walkFiles(root, await validateAgentPath(root, path ?? '.'));
          const declaration = new RegExp(
            `\\b(?:class|interface|type|function|const|let|var|enum)\\s+${symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`,
          );
          const reference = new RegExp(`\\b${symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
          const matcher = name === 'find_symbol' ? declaration : reference;
          const matches: Array<{ path: string; line: number; text: string }> = [];
          for (const file of files) {
            try {
              const lines = (await readFile(file, 'utf8')).split('\n');
              lines.forEach((text, index) => {
                if (matcher.test(text))
                  matches.push({ path: relative(root, file), line: index + 1, text });
              });
            } catch {
              // Binary or unreadable files are ignored.
            }
          }
          return { matches };
        },
      }),
    );
  }
  register(
    defineTool(ctx, {
      name: 'inspect_git_history',
      description: 'Inspect recent Git history.',
      permission: 'read',
      inputSchema: z.object({ maxCount: z.number().int().positive().max(100).default(20) }),
      outputSchema: textResultSchema,
      async execute({ maxCount }) {
        return {
          content: await requireGit(ctx).log(ctx.workspaceRoot, [
            '--oneline',
            `--max-count=${maxCount}`,
          ]),
        };
      },
    }),
  );
  register(
    defineTool(ctx, {
      name: 'inspect_dependencies',
      description: 'Read package dependency manifests.',
      permission: 'read',
      inputSchema: z.object({ path: z.string().default('package.json') }),
      outputSchema: z.object({ manifest: z.record(z.unknown()) }),
      async execute({ path }) {
        const content = await readFile(
          await validateAgentPath(ctx.workspaceRoot, path ?? 'package.json'),
          'utf8',
        );
        return { manifest: z.record(z.unknown()).parse(JSON.parse(content)) };
      },
    }),
  );

  register(
    defineTool(ctx, {
      name: 'apply_patch',
      description: 'Apply exact text replacements atomically.',
      permission: 'write',
      inputSchema: z.object({
        path: pathSchema,
        replacements: z.array(z.object({ oldText: z.string(), newText: z.string() })).min(1),
      }),
      outputSchema: mutationResultSchema,
      mutatesState: true,
      async execute({ path, replacements }) {
        const target = await validateAgentPath(ctx.workspaceRoot, path);
        let content = await readFile(target, 'utf8');
        for (const replacement of replacements) {
          const first = content.indexOf(replacement.oldText);
          if (first < 0 || content.indexOf(replacement.oldText, first + 1) >= 0) {
            throw new AgentToolError('Patch text must match exactly once');
          }
          content = `${content.slice(0, first)}${replacement.newText}${content.slice(first + replacement.oldText.length)}`;
        }
        await atomicWrite(target, content);
        return { path, success: true };
      },
    }),
  );
  for (const [name, mustExist, mustNotExist] of [
    ['write_file', false, false],
    ['create_file', false, true],
  ] as const) {
    register(
      defineTool(ctx, {
        name,
        description: `${name === 'create_file' ? 'Create' : 'Write'} a file atomically.`,
        permission: 'write',
        inputSchema: z.object({ path: pathSchema, content: z.string() }),
        outputSchema: mutationResultSchema,
        mutatesState: true,
        async execute({ path, content }) {
          const target = await validateAgentPath(ctx.workspaceRoot, path);
          const exists = await pathExists(target);
          if (mustExist && !exists) throw new AgentToolError('File does not exist', 'NOT_FOUND');
          if (mustNotExist && exists) throw new AgentToolError('File already exists');
          await atomicWrite(target, content);
          return { path, success: true };
        },
      }),
    );
  }
  register(
    defineTool(ctx, {
      name: 'move_file',
      description: 'Move a file within the workspace.',
      permission: 'write',
      inputSchema: z.object({ source: pathSchema, destination: pathSchema }),
      outputSchema: mutationResultSchema,
      mutatesState: true,
      async execute({ source, destination }) {
        const from = await validateAgentPath(ctx.workspaceRoot, source);
        const to = await validateAgentPath(ctx.workspaceRoot, destination);
        await mkdir(dirname(to), { recursive: true });
        await rename(from, to);
        return { path: destination, success: true };
      },
    }),
  );
  register(
    defineTool(ctx, {
      name: 'delete_file',
      description: 'Delete a workspace file.',
      permission: 'write',
      inputSchema: z.object({ path: pathSchema }),
      outputSchema: mutationResultSchema,
      mutatesState: true,
      mayRequireApproval: true,
      async execute({ path }) {
        const target = await validateAgentPath(ctx.workspaceRoot, path);
        if (!(await stat(target)).isFile()) throw new AgentToolError('Path is not a file');
        await rm(target);
        return { path, success: true };
      },
    }),
  );
  register(
    defineTool(ctx, {
      name: 'create_directory',
      description: 'Create a workspace directory.',
      permission: 'write',
      inputSchema: z.object({ path: pathSchema }),
      outputSchema: mutationResultSchema,
      mutatesState: true,
      async execute({ path }) {
        const target = await validateAgentPath(ctx.workspaceRoot, path);
        await mkdir(target, { recursive: true });
        return { path, success: true };
      },
    }),
  );

  register(
    defineTool(ctx, {
      name: 'run_command',
      description: 'Run an argument-array command in the sandbox.',
      permission: 'command',
      inputSchema: commandSchema,
      outputSchema: unknownResultSchema,
      mutatesState: true,
      mayRequireApproval: true,
      async execute(command) {
        const { sandbox, id } = requireSandbox(ctx);
        return sandbox.execCommand(id, command);
      },
    }),
  );
  register(
    defineTool(ctx, {
      name: 'start_process',
      description: 'Start a background process in the sandbox.',
      permission: 'command',
      inputSchema: commandSchema,
      outputSchema: unknownResultSchema,
      mutatesState: true,
      mayRequireApproval: true,
      async execute(command): Promise<ProcessHandle> {
        const { sandbox, id } = requireSandbox(ctx);
        return sandbox.startProcess(id, command);
      },
    }),
  );
  register(
    defineTool(ctx, {
      name: 'read_process_output',
      description: 'Read buffered sandbox process output.',
      permission: 'command',
      inputSchema: z.object({
        processId: z.string().min(1),
        maxBytes: z.number().int().positive().optional(),
      }),
      outputSchema: unknownResultSchema,
      async execute({ processId, maxBytes }): Promise<ProcessOutput> {
        const { sandbox, id } = requireSandbox(ctx);
        return sandbox.readProcessOutput(id, processId, maxBytes);
      },
    }),
  );
  register(
    defineTool(ctx, {
      name: 'stop_process',
      description: 'Stop a sandbox process.',
      permission: 'command',
      inputSchema: z.object({ processId: z.string().min(1) }),
      outputSchema: z.object({ success: z.boolean() }),
      mutatesState: true,
      mayRequireApproval: true,
      async execute({ processId }) {
        const { sandbox, id } = requireSandbox(ctx);
        await sandbox.stopProcess(id, processId);
        return { success: true };
      },
    }),
  );

  const gitTools: Array<AgentTool> = [
    defineTool(ctx, {
      name: 'git_status',
      description: 'Show Git status.',
      permission: 'git',
      inputSchema: emptySchema,
      outputSchema: textResultSchema,
      async execute() {
        return { content: await requireGit(ctx).status(ctx.workspaceRoot) };
      },
    }),
    defineTool(ctx, {
      name: 'git_diff',
      description: 'Show Git diff.',
      permission: 'git',
      inputSchema: z.object({ args: z.array(z.string()).default([]) }),
      outputSchema: textResultSchema,
      async execute({ args }) {
        return { content: await requireGit(ctx).diff(ctx.workspaceRoot, args) };
      },
    }),
    defineTool(ctx, {
      name: 'git_log',
      description: 'Show Git log.',
      permission: 'git',
      inputSchema: z.object({ args: z.array(z.string()).default([]) }),
      outputSchema: textResultSchema,
      async execute({ args }) {
        return { content: await requireGit(ctx).log(ctx.workspaceRoot, args) };
      },
    }),
    defineTool(ctx, {
      name: 'git_show',
      description: 'Show a Git object.',
      permission: 'git',
      inputSchema: z.object({ object: z.string().min(1), args: z.array(z.string()).default([]) }),
      outputSchema: textResultSchema,
      async execute({ object, args }) {
        return { content: await requireGit(ctx).show(ctx.workspaceRoot, object, args) };
      },
    }),
    defineTool(ctx, {
      name: 'git_branch',
      description: 'List or manage Git branches.',
      permission: 'git',
      inputSchema: z.object({
        args: z.array(z.string()).default([]),
        mutating: z.boolean().default(false),
      }),
      outputSchema: textResultSchema,
      mutatesState: true,
      mayRequireApproval: true,
      async execute({ args }) {
        return { content: await requireGit(ctx).branch(ctx.workspaceRoot, args) };
      },
    }),
    defineTool(ctx, {
      name: 'git_commit',
      description: 'Create a Git commit.',
      permission: 'git',
      inputSchema: z.object({ message: z.string().min(1), paths: z.array(z.string()).default([]) }),
      outputSchema: textResultSchema,
      mutatesState: true,
      mayRequireApproval: true,
      async execute({ message, paths }) {
        return { content: await requireGit(ctx).commit(ctx.workspaceRoot, message, paths) };
      },
    }),
    defineTool(ctx, {
      name: 'git_push',
      description: 'Push a Git branch.',
      permission: 'git',
      inputSchema: z.object({
        remote: z.string().default('origin'),
        branch: z.string().optional(),
        setUpstream: z.boolean().default(false),
        forceWithLease: z.boolean().default(false),
      }),
      outputSchema: textResultSchema,
      mutatesState: true,
      mayRequireApproval: true,
      async execute(input) {
        return { content: await requireGit(ctx).push(ctx.workspaceRoot, input) };
      },
    }),
  ];
  gitTools.forEach((tool) => register(tool));

  const packageManagerCommand =
    (script: string) =>
    (_input: Record<string, unknown>): Command => ({
      executable: 'pnpm',
      args: [script],
    });
  register(
    commandTool(
      ctx,
      'run_tests',
      'Run the project test suite.',
      packageManagerCommand('test'),
      emptySchema,
      'verification',
    ),
  );
  register(
    commandTool(
      ctx,
      'run_lint',
      'Run the project linter.',
      packageManagerCommand('lint'),
      emptySchema,
      'verification',
    ),
  );
  register(
    commandTool(
      ctx,
      'run_typecheck',
      'Run project type checking.',
      packageManagerCommand('typecheck'),
      emptySchema,
      'verification',
    ),
  );
  register(
    commandTool(
      ctx,
      'run_build',
      'Run the project build.',
      packageManagerCommand('build'),
      emptySchema,
      'verification',
    ),
  );
  register(
    defineTool(ctx, {
      name: 'inspect_test_report',
      description: 'Read a test report from the workspace.',
      permission: 'verification',
      inputSchema: z.object({ path: pathSchema }),
      outputSchema: textResultSchema,
      async execute({ path }) {
        return {
          content: await readFile(await validateAgentPath(ctx.workspaceRoot, path), 'utf8'),
        };
      },
    }),
  );

  const browserTool = <T extends Record<string, unknown>>(
    name: string,
    description: string,
    schema: ZodType<T>,
    invoke: (browser: BrowserToolAdapter, input: T) => Promise<unknown>,
  ) =>
    defineTool(ctx, {
      name,
      description,
      permission: 'browser',
      inputSchema: schema,
      outputSchema: unknownResultSchema,
      mutatesState: true,
      mayRequireApproval: true,
      async execute(input) {
        if (!ctx.browser) {
          throw new AgentToolError(
            'DOCKER_UNAVAILABLE: Playwright browser support is unavailable in this sandbox',
            'DOCKER_UNAVAILABLE',
          );
        }
        return invoke(ctx.browser, input);
      },
    });
  register(
    browserTool(
      'open_page',
      'Open a browser page.',
      z.object({ url: z.string().url() }),
      (browser, input) => browser.openPage(String(input.url)),
    ),
  );
  register(
    browserTool(
      'click',
      'Click a page element.',
      z.object({ selector: z.string().min(1) }),
      (browser, input) => browser.click(String(input.selector)),
    ),
  );
  register(
    browserTool(
      'type',
      'Type into a page element.',
      z.object({ selector: z.string().min(1), text: z.string() }),
      (browser, input) => browser.type(String(input.selector), String(input.text)),
    ),
  );
  register(
    browserTool(
      'take_screenshot',
      'Capture a browser screenshot.',
      z.object({ path: z.string().optional() }),
      (browser, input) =>
        browser.takeScreenshot(typeof input.path === 'string' ? input.path : undefined),
    ),
  );

  return registry;
}

export type { CommandResult };
