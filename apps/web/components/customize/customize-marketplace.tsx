'use client';

import {
  ArrowSquareOutIcon,
  GraduationCapIcon,
  MagnifyingGlassIcon,
  PlugsConnectedIcon,
  PlusIcon,
} from '@phosphor-icons/react';
import Link from 'next/link';
import { useDeferredValue, useMemo, useState } from 'react';

import { IntegrationRow } from '@/components/customize/integration-row';
import { McpEditorDialog } from '@/components/customize/mcp-editor-dialog';
import { SkillEditorDialog } from '@/components/customize/skill-editor-dialog';
import { ProjectConfigDialog } from '@/components/projects/project-config-dialog';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { useGitHubConnection, usePlugins, useUpdatePlugin } from '@/lib/api/hooks';
import type { Plugin } from '@/lib/api/types';
import { useSkillActions, useSkills, type Skill } from '@/lib/skills/store';
import { cn } from '@/lib/utils';
import type { CustomizeIntegration, CustomizeKindFilter } from '@/types/customize';

const kindFilters: { id: CustomizeKindFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'plugin', label: 'Plugins' },
  { id: 'mcp', label: 'MCP servers' },
  { id: 'skill', label: 'Skills' },
];

function matchesQuery(integration: CustomizeIntegration, query: string) {
  if (!query) return true;
  const haystack = [
    integration.name,
    integration.description,
    integration.category,
    integration.connectedAccount,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return haystack.includes(query);
}

function IntegrationSection({
  title,
  integrations,
  onConnect,
  onDisconnect,
  onSettings,
}: {
  title: string;
  integrations: CustomizeIntegration[];
  onConnect?: (id: string) => void;
  onDisconnect?: (id: string) => void;
  onSettings?: (id: string) => void;
}) {
  if (integrations.length === 0) return null;

  const groups = new Map<string, CustomizeIntegration[]>();
  for (const integration of integrations) {
    const current = groups.get(integration.category) ?? [];
    current.push(integration);
    groups.set(integration.category, current);
  }

  return (
    <section className="mb-10 last:mb-0">
      <h2 className="text-muted-foreground mb-4 text-[13px] font-medium">{title}</h2>
      <div className="space-y-6">
        {Array.from(groups.entries()).map(([category, items]) => (
          <div key={category}>
            <h3 className="text-foreground mb-1 text-sm font-medium">{category}</h3>
            <div>
              {items.map((integration) => (
                <IntegrationRow
                  key={integration.id}
                  integration={integration}
                  onConnect={onConnect}
                  onDisconnect={onDisconnect}
                  onSettings={onSettings}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function CustomizeMarketplace() {
  const plugins = usePlugins();
  const github = useGitHubConnection();
  const updatePlugin = useUpdatePlugin();
  const skills = useSkills();
  const skillActions = useSkillActions();

  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<CustomizeKindFilter>('all');
  const [repositoryDialogOpen, setRepositoryDialogOpen] = useState(false);
  const [mcpDialogOpen, setMcpDialogOpen] = useState(false);
  const [editingPlugin, setEditingPlugin] = useState<Plugin | null>(null);
  const [skillDialogOpen, setSkillDialogOpen] = useState(false);
  const [editingSkill, setEditingSkill] = useState<Skill | null>(null);

  const integrations = useMemo<CustomizeIntegration[]>(
    () => [
      {
        id: 'github:connection',
        name: 'GitHub',
        description:
          'Discover repositories, clone private code, push branches, and open pull requests.',
        category: 'Source control',
        kind: 'plugin' as const,
        brand: 'github' as const,
        status: github.data?.connected ? ('connected' as const) : ('available' as const),
        connectedAccount: github.data?.account ? `@${github.data.account.login}` : undefined,
        scope: 'team' as const,
        repositoryIds: [] as string[],
      },
      ...(plugins.data ?? []).map((plugin) => ({
        id: `plugin:${plugin.id}`,
        name: plugin.name,
        description:
          plugin.endpoint ??
          (plugin.command
            ? `${plugin.command} ${(plugin.args ?? []).join(' ')}`.trim()
            : undefined),
        category: 'MCP servers',
        kind: 'mcp' as const,
        brand: 'generic' as const,
        status: plugin.enabled ? ('connected' as const) : ('available' as const),
        connectedAccount: plugin.type.replaceAll('_', ' '),
        scope: 'team' as const,
        repositoryIds: plugin.projectId ? [plugin.projectId] : [],
      })),
      ...skills.map((skill) => ({
        id: `skill:${skill.id}`,
        name: skill.name,
        description: skill.description || skill.instructions,
        category: 'Skills',
        kind: 'skill' as const,
        brand: 'generic' as const,
        status: skill.enabled ? ('connected' as const) : ('available' as const),
        connectedAccount: skill.description || undefined,
        scope: 'self' as const,
        repositoryIds: [] as string[],
      })),
    ],
    [github.data, plugins.data, skills],
  );

  const deferredQuery = useDeferredValue(query);
  const normalizedQuery = deferredQuery.trim().toLowerCase();

  const filtered = useMemo(
    () =>
      integrations.filter(
        (integration) =>
          (kind === 'all' || integration.kind === kind) &&
          matchesQuery(integration, normalizedQuery),
      ),
    [integrations, kind, normalizedQuery],
  );

  const added = useMemo(
    () => filtered.filter((integration) => integration.status === 'connected'),
    [filtered],
  );
  const discover = useMemo(
    () => filtered.filter((integration) => integration.status !== 'connected'),
    [filtered],
  );
  const hasResults = added.length > 0 || discover.length > 0;

  const openAddMcp = () => {
    setEditingPlugin(null);
    setMcpDialogOpen(true);
  };
  const openAddSkill = () => {
    setEditingSkill(null);
    setSkillDialogOpen(true);
  };

  const handleConnect = (id: string) => {
    if (id === 'github:connection') {
      setRepositoryDialogOpen(true);
      return;
    }
    const [itemKind, itemId] = id.split(':');
    if (itemKind === 'plugin' && itemId) {
      updatePlugin.mutate({ pluginId: itemId, input: { enabled: true } });
    }
    if (itemKind === 'skill' && itemId) {
      skillActions.update(itemId, { enabled: true });
    }
  };

  const handleDisconnect = (id: string) => {
    if (id === 'github:connection') {
      setRepositoryDialogOpen(true);
      return;
    }
    const [itemKind, itemId] = id.split(':');
    if (itemKind === 'plugin' && itemId) {
      updatePlugin.mutate({ pluginId: itemId, input: { enabled: false } });
    }
    if (itemKind === 'skill' && itemId) {
      skillActions.update(itemId, { enabled: false });
    }
  };

  const handleSettings = (id: string) => {
    if (id === 'github:connection') {
      setRepositoryDialogOpen(true);
      return;
    }
    const [itemKind, itemId] = id.split(':');
    if (itemKind === 'plugin' && itemId) {
      const plugin = (plugins.data ?? []).find((row) => row.id === itemId) ?? null;
      setEditingPlugin(plugin);
      setMcpDialogOpen(true);
    }
    if (itemKind === 'skill' && itemId) {
      const skill = skills.find((row) => row.id === itemId) ?? null;
      setEditingSkill(skill);
      setSkillDialogOpen(true);
    }
  };

  const clearFilters = () => {
    setQuery('');
    setKind('all');
  };

  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-6 flex shrink-0 items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">Customize</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Connect MCP servers and reusable skills for your coding agent. Model providers live in{' '}
            <Link href="/settings/ai" className="text-foreground underline underline-offset-2">
              Settings
            </Link>
            .
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button type="button" variant="outline" size="sm" onClick={openAddSkill}>
            <GraduationCapIcon className="size-3.5" />
            New skill
          </Button>
          <Button type="button" size="sm" onClick={openAddMcp}>
            <PlusIcon className="size-3.5" />
            Add MCP
          </Button>
        </div>
      </header>

      <div className="mb-6 shrink-0 space-y-3">
        <div className="relative">
          <MagnifyingGlassIcon
            className="text-muted-foreground pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2"
            weight="regular"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search plugins, MCP servers, skills..."
            aria-label="Search plugins, MCP servers, and skills"
            className="border-border/70 bg-card h-10 rounded-xl pl-9 text-[13px] shadow-none"
          />
        </div>

        <div
          role="radiogroup"
          aria-label="Integration type"
          className="scrollbar-none -mx-1 flex items-center gap-1 overflow-x-auto px-1 pb-0.5"
        >
          {kindFilters.map((filter) => {
            const isActive = kind === filter.id;
            return (
              <button
                key={filter.id}
                type="button"
                role="radio"
                aria-checked={isActive}
                onClick={() => setKind(filter.id)}
                className={cn(
                  'shrink-0 rounded-md px-2.5 py-1.5 text-[13px] font-medium transition-colors',
                  'focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-2',
                  isActive
                    ? 'bg-sidebar-accent text-foreground'
                    : 'text-muted-foreground hover:text-foreground hover:bg-sidebar-accent/50',
                )}
              >
                {filter.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-8">
        {plugins.isError || github.isError ? (
          <p role="alert" className="text-destructive mb-4 text-sm">
            Integrations are unavailable while the Vora API is offline.
          </p>
        ) : null}
        {hasResults ? (
          <>
            <IntegrationSection
              title="Added"
              integrations={added}
              onDisconnect={handleDisconnect}
              onSettings={handleSettings}
            />
            <IntegrationSection
              title="Discover"
              integrations={discover}
              onConnect={handleConnect}
            />
          </>
        ) : (
          <Empty className="border-border/60 bg-card/40 mt-2 border border-dashed py-14">
            <EmptyHeader>
              <div className="text-muted-foreground mb-1 flex gap-2">
                <PlugsConnectedIcon className="size-5" />
                <GraduationCapIcon className="size-5" />
              </div>
              <EmptyTitle>Nothing here yet</EmptyTitle>
              <EmptyDescription>
                Add an MCP server to give Vora more tools, or create a skill to reuse instructions
                across tasks.
              </EmptyDescription>
            </EmptyHeader>
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={openAddMcp}>
                Add MCP server
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={openAddSkill}>
                New skill
              </Button>
            </div>
            {query || kind !== 'all' ? (
              <button
                type="button"
                onClick={clearFilters}
                className="text-muted-foreground hover:text-foreground mt-1 inline-flex items-center gap-1 text-xs"
              >
                Clear filters
              </button>
            ) : null}
          </Empty>
        )}

        <div className="border-border/60 mt-4 flex items-center justify-between gap-3 rounded-xl border border-dashed px-4 py-3">
          <p className="text-muted-foreground text-[13px]">
            Looking for model providers or API keys?
          </p>
          <Link
            href="/settings/ai"
            className="text-foreground inline-flex items-center gap-1 text-[13px] font-medium underline-offset-2 hover:underline"
          >
            Open AI settings
            <ArrowSquareOutIcon className="size-3.5" />
          </Link>
        </div>
      </div>

      <McpEditorDialog
        open={mcpDialogOpen}
        onOpenChange={setMcpDialogOpen}
        plugin={editingPlugin}
      />
      <SkillEditorDialog
        open={skillDialogOpen}
        onOpenChange={setSkillDialogOpen}
        skill={editingSkill}
      />
      {repositoryDialogOpen ? (
        <ProjectConfigDialog open onOpenChange={setRepositoryDialogOpen} />
      ) : null}
    </div>
  );
}
