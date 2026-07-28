'use client';

import { useMemo, useState } from 'react';
import { GithubLogoIcon, MagnifyingGlassIcon, PlusIcon } from '@phosphor-icons/react';

import { ProjectConfigDialog } from '@/components/projects/project-config-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  useCodebaseFiles,
  useCodebaseKnowledge,
  useCodebaseSearch,
  useCodebaseSymbols,
  useCodebaseTree,
  useGitHubConnection,
  useIndexProject,
  useIndexStatus,
  useProjects,
} from '@/lib/api/hooks';
import type { CodebaseTree } from '@/lib/api/types';

function flattenTree(
  tree: CodebaseTree,
  depth = 0,
): Array<{ name: string; depth: number; file: boolean }> {
  return Object.entries(tree).flatMap(([name, node]) => {
    if ((node as { type?: string }).type === 'file') return [{ name, depth, file: true }];
    return [{ name, depth, file: false }, ...flattenTree(node as CodebaseTree, depth + 1)];
  });
}

export function CodebaseView() {
  const projects = useProjects();
  const github = useGitHubConnection();
  const [projectDialogOpen, setProjectDialogOpen] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const projectId = selectedProjectId ?? projects.data?.[0]?.id ?? null;
  const [query, setQuery] = useState('');
  const tree = useCodebaseTree(projectId);
  const files = useCodebaseFiles(projectId);
  const symbols = useCodebaseSymbols(projectId);
  const knowledge = useCodebaseKnowledge(projectId);
  const search = useCodebaseSearch(projectId, query);
  const indexProject = useIndexProject();
  const indexStatus = useIndexStatus(projectId);

  const selectedProject = projects.data?.find((project) => project.id === projectId);
  const entries = useMemo(() => flattenTree(tree.data ?? {}), [tree.data]);

  return (
    <div className="mx-auto flex h-full w-full max-w-5xl flex-col px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-6 flex shrink-0 flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">Codebase</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Browse indexed files, symbols, search, and repository knowledge.
          </p>
          {indexStatus.data ? (
            <p className="text-muted-foreground mt-2 text-xs">
              Index status: {indexStatus.data.status}
              {indexStatus.data.indexedCommit
                ? ` · commit ${indexStatus.data.indexedCommit.slice(0, 12)}`
                : ''}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {github.data?.connected && github.data.account ? (
            <Badge variant="outline" className="h-8 gap-1.5 px-2.5">
              <GithubLogoIcon className="size-3.5" weight="fill" />@{github.data.account.login}
            </Badge>
          ) : null}
          {projectId ? (
            <Select
              value={projectId}
              onValueChange={(value) => setSelectedProjectId(value || null)}
            >
              <SelectTrigger className="min-w-48">
                {selectedProject?.name ?? 'Select repository'}
              </SelectTrigger>
              <SelectContent>
                {(projects.data ?? []).map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
          <Button variant="outline" onClick={() => setProjectDialogOpen(true)}>
            <PlusIcon className="size-4" />
            Add repository
          </Button>
          {projectId ? (
            <Button
              variant="outline"
              disabled={indexProject.isPending}
              onClick={() => indexProject.mutate(projectId)}
            >
              {indexProject.isPending ? 'Queuing…' : 'Reindex'}
            </Button>
          ) : null}
        </div>
      </header>

      {!projectId ? (
        <div className="border-border/60 rounded-xl border border-dashed p-10 text-center">
          <p className="text-sm font-medium">No repository connected</p>
          <p className="text-muted-foreground mt-1 text-sm">
            Add a GitHub or local repository to index and inspect its codebase.
          </p>
          <Button className="mt-4" size="sm" onClick={() => setProjectDialogOpen(true)}>
            Add repository
          </Button>
        </div>
      ) : (
        <Tabs defaultValue="tree" className="min-h-0 flex-1">
          <TabsList>
            <TabsTrigger value="tree">Tree</TabsTrigger>
            <TabsTrigger value="search">Search</TabsTrigger>
            <TabsTrigger value="symbols">Symbols</TabsTrigger>
            <TabsTrigger value="knowledge">Knowledge</TabsTrigger>
          </TabsList>

          <TabsContent value="tree" className="mt-4 min-h-0 overflow-y-auto">
            <div className="mb-3 flex gap-2">
              <Badge variant="outline">{files.data?.length ?? 0} files</Badge>
              <Badge variant="outline">{symbols.data?.length ?? 0} symbols</Badge>
            </div>
            {tree.isError ? (
              <div className="border-border/60 rounded-xl border border-dashed p-8 text-center">
                <p className="text-muted-foreground text-sm">
                  No repository index is available yet.
                </p>
                <Button className="mt-4" size="sm" onClick={() => indexProject.mutate(projectId)}>
                  Start indexing
                </Button>
              </div>
            ) : (
              <div className="border-border/60 rounded-xl border p-3 font-mono text-xs">
                {entries.map((entry, index) => (
                  <div
                    key={`${entry.depth}-${entry.name}-${index}`}
                    className="hover:bg-muted rounded px-2 py-1"
                    style={{ paddingLeft: `${entry.depth * 16 + 8}px` }}
                  >
                    <span className={entry.file ? 'text-foreground' : 'text-muted-foreground'}>
                      {entry.file ? '· ' : '▸ '}
                      {entry.name}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </TabsContent>

          <TabsContent value="search" className="mt-4">
            <div className="relative mb-4">
              <MagnifyingGlassIcon className="text-muted-foreground absolute left-3 top-1/2 size-4 -translate-y-1/2" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search indexed paths, languages, and symbols"
                className="pl-9"
              />
            </div>
            <div className="space-y-2">
              {(search.data?.files ?? []).map((file) => (
                <div key={file.id} className="border-border/60 rounded-lg border px-3 py-2 text-sm">
                  {file.path}
                  {file.language ? (
                    <span className="text-muted-foreground ml-2">{file.language}</span>
                  ) : null}
                </div>
              ))}
              {(search.data?.symbols ?? []).map((symbol) => (
                <div
                  key={symbol.id}
                  className="border-border/60 rounded-lg border px-3 py-2 text-sm"
                >
                  {symbol.qualifiedName ?? symbol.name}
                  <span className="text-muted-foreground ml-2">{symbol.kind}</span>
                </div>
              ))}
              {query &&
              search.isSuccess &&
              !search.data.files.length &&
              !search.data.symbols.length ? (
                <p className="text-muted-foreground py-8 text-center text-sm">No matches found.</p>
              ) : null}
            </div>
          </TabsContent>

          <TabsContent value="symbols" className="mt-4 space-y-2 overflow-y-auto">
            {(symbols.data ?? []).map((symbol) => (
              <div key={symbol.id} className="border-border/60 rounded-lg border px-3 py-2">
                <p className="text-sm font-medium">{symbol.qualifiedName ?? symbol.name}</p>
                <p className="text-muted-foreground text-xs">
                  {symbol.kind} · lines {symbol.startLine}–{symbol.endLine}
                </p>
              </div>
            ))}
          </TabsContent>

          <TabsContent value="knowledge" className="mt-4 space-y-3 overflow-y-auto">
            {(knowledge.data ?? []).map((item) => (
              <article key={item.id} className="border-border/60 rounded-xl border p-4">
                <div className="mb-2 flex items-center gap-2">
                  <h2 className="text-sm font-medium">{item.key}</h2>
                  <Badge variant="secondary">{item.category}</Badge>
                </div>
                <p className="text-muted-foreground whitespace-pre-wrap text-sm">{item.content}</p>
              </article>
            ))}
          </TabsContent>
        </Tabs>
      )}
      {projectDialogOpen ? (
        <ProjectConfigDialog
          open
          onOpenChange={setProjectDialogOpen}
          onProjectSelected={(project) => setSelectedProjectId(project.id)}
        />
      ) : null}
    </div>
  );
}
