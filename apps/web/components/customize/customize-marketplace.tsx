'use client';

import { FolderIcon, MagnifyingGlassIcon, PlusIcon } from '@phosphor-icons/react';
import { useDeferredValue, useMemo, useState } from 'react';

import { IntegrationRow } from '@/components/customize/integration-row';
import { ProviderByokDialog } from '@/components/customize/provider-byok-dialog';
import { ProjectConfigDialog } from '@/components/projects/project-config-dialog';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import {
  useEnvironment,
  useGitHubConnection,
  usePlugins,
  useProjects,
  useProviders,
  useSecrets,
  useUpdatePlugin,
  useUpdateProvider,
} from '@/lib/api/hooks';
import type { Provider } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import type { CustomizeIntegration, CustomizeKindFilter, CustomizeScope } from '@/types/customize';

const MODEL_PROVIDER_DISCOVER_ID = 'discover:model_provider';

const kindFilters: { id: CustomizeKindFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'plugin', label: 'Plugins' },
  { id: 'mcp', label: 'MCPs' },
  { id: 'skill', label: 'Skills' },
];

const scopeOptions: { id: CustomizeScope; label: string }[] = [
  { id: 'self', label: 'Myself' },
  { id: 'team', label: 'Team' },
];

function filterIntegrations({
  integrations,
  query,
  scope,
  repositoryId,
  kind,
}: {
  integrations: CustomizeIntegration[];
  query: string;
  scope: CustomizeScope;
  repositoryId: string;
  kind: CustomizeKindFilter;
}) {
  const normalizedQuery = query.trim().toLowerCase();

  return integrations.filter((integration) => {
    if (integration.scope !== scope) {
      return false;
    }

    if (repositoryId !== 'all') {
      const matchesRepo =
        integration.repositoryIds.length === 0 || integration.repositoryIds.includes(repositoryId);

      if (!matchesRepo) {
        return false;
      }
    }

    if (kind !== 'all' && integration.kind !== kind) {
      return false;
    }

    if (!normalizedQuery) {
      return true;
    }

    const haystack = [
      integration.name,
      integration.description,
      integration.category,
      integration.connectedAccount,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });
}

function groupByCategory(integrations: CustomizeIntegration[]) {
  const groups = new Map<string, CustomizeIntegration[]>();

  for (const integration of integrations) {
    const current = groups.get(integration.category) ?? [];
    current.push(integration);
    groups.set(integration.category, current);
  }

  return Array.from(groups.entries());
}

function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: { id: T; label: string }[];
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="bg-muted/70 inline-flex shrink-0 rounded-lg p-0.5"
    >
      {options.map((option) => {
        const isActive = value === option.id;

        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={isActive}
            onClick={() => onChange(option.id)}
            className={cn(
              'rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors',
              'focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-2',
              isActive
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function IntegrationSection({
  title,
  groups,
  onConnect,
  onDisconnect,
  onSettings,
}: {
  title: string;
  groups: [string, CustomizeIntegration[]][];
  onConnect?: (id: string) => void;
  onDisconnect?: (id: string) => void;
  onSettings?: (id: string) => void;
}) {
  if (groups.length === 0) {
    return null;
  }

  return (
    <section className="mb-10 last:mb-0">
      <h2 className="text-muted-foreground mb-4 text-[13px] font-medium">{title}</h2>

      <div className="space-y-6">
        {groups.map(([category, items]) => (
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
  const projects = useProjects();
  const plugins = usePlugins();
  const providers = useProviders();
  const secrets = useSecrets();
  const github = useGitHubConnection();
  const updatePlugin = useUpdatePlugin();
  const updateProvider = useUpdateProvider();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<CustomizeScope>('team');
  const [repositoryId, setRepositoryId] = useState('all');
  const [kind, setKind] = useState<CustomizeKindFilter>('all');
  const [providerDialogOpen, setProviderDialogOpen] = useState(false);
  const [repositoryDialogOpen, setRepositoryDialogOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null);
  const environment = useEnvironment(repositoryId === 'all' ? null : repositoryId);
  const repositories = useMemo(
    () => [
      { id: 'all', label: 'All repositories' },
      ...(projects.data ?? []).map((project) => ({ id: project.id, label: project.slug })),
    ],
    [projects.data],
  );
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
      ...(providers.data ?? []).map((provider) => ({
        id: `provider:${provider.id}`,
        name: provider.name,
        description: provider.baseUrl
          ? `${provider.providerType.replaceAll('_', ' ')} · ${provider.baseUrl}`
          : `${provider.providerType.replaceAll('_', ' ')} model provider`,
        category: 'Model providers',
        kind: 'plugin' as const,
        brand: 'generic' as const,
        status: provider.enabled ? ('connected' as const) : ('available' as const),
        connectedAccount: provider.hasApiKey
          ? `${provider.providerType.replaceAll('_', ' ')} · key configured${
              provider.modelCount ? ` · ${provider.modelCount} models` : ''
            }`
          : provider.providerType.replaceAll('_', ' '),
        scope: 'team' as const,
        repositoryIds: [] as string[],
      })),
      {
        id: MODEL_PROVIDER_DISCOVER_ID,
        name: 'Model provider',
        description:
          'Connect OpenAI, Anthropic, Google Gemini, Ollama, or an OpenAI-compatible gateway and discover its models.',
        category: 'Model providers',
        kind: 'plugin' as const,
        brand: 'generic' as const,
        status: 'available' as const,
        scope: 'team' as const,
        repositoryIds: [] as string[],
      },
      ...(plugins.data ?? []).map((plugin) => ({
        id: `plugin:${plugin.id}`,
        name: plugin.name,
        description:
          plugin.endpoint ??
          (plugin.command ? `${plugin.command} ${(plugin.args ?? []).join(' ')}` : undefined),
        category: 'MCP servers',
        kind: 'mcp' as const,
        brand: 'generic' as const,
        status: plugin.enabled ? ('connected' as const) : ('available' as const),
        connectedAccount: plugin.type.replaceAll('_', ' '),
        scope: 'team' as const,
        repositoryIds: plugin.projectId ? [plugin.projectId] : [],
      })),
      ...(secrets.data ?? [])
        .filter((secret) => secret.name !== 'github-connection-token')
        .map((secret) => ({
          id: `secret:${secret.id}`,
          name: secret.name,
          description: secret.description ?? `${secret.scope} credential`,
          category: 'Secrets',
          kind: 'plugin' as const,
          brand: 'generic' as const,
          status: 'connected' as const,
          connectedAccount: `${secret.scope} secret`,
          scope: 'team' as const,
          repositoryIds: secret.scope === 'project' && secret.scopeId ? [secret.scopeId] : [],
          readOnly: true,
        })),
      ...(environment.data
        ? [
            {
              id: `environment:${environment.data.id}`,
              name: environment.data.name,
              description: environment.data.dockerfilePath
                ? `Dockerfile: ${environment.data.dockerfilePath}`
                : `Build context: ${environment.data.buildContext}`,
              category: 'Environment',
              kind: 'plugin' as const,
              brand: 'generic' as const,
              status: 'connected' as const,
              connectedAccount: environment.data.enabled ? 'enabled' : 'disabled',
              scope: 'team' as const,
              repositoryIds: [environment.data.projectId],
              readOnly: true,
            },
          ]
        : []),
    ],
    [environment.data, github.data, plugins.data, providers.data, secrets.data],
  );

  const deferredQuery = useDeferredValue(query);

  const filteredIntegrations = useMemo(
    () =>
      filterIntegrations({
        integrations,
        query: deferredQuery,
        scope,
        repositoryId,
        kind,
      }),
    [integrations, deferredQuery, scope, repositoryId, kind],
  );

  const addedIntegrations = useMemo(
    () => filteredIntegrations.filter((integration) => integration.status === 'connected'),
    [filteredIntegrations],
  );

  const discoverIntegrations = useMemo(
    () =>
      filteredIntegrations.filter(
        (integration) => integration.status === 'available' || integration.status === 'coming-soon',
      ),
    [filteredIntegrations],
  );

  const addedGroups = useMemo(() => groupByCategory(addedIntegrations), [addedIntegrations]);
  const discoverGroups = useMemo(
    () => groupByCategory(discoverIntegrations),
    [discoverIntegrations],
  );

  const hasResults = addedGroups.length > 0 || discoverGroups.length > 0;

  const openCreateProvider = () => {
    setEditingProvider(null);
    setProviderDialogOpen(true);
  };

  const handleConnect = (id: string) => {
    if (id === 'github:connection') {
      setRepositoryDialogOpen(true);
      return;
    }
    if (id === MODEL_PROVIDER_DISCOVER_ID) {
      openCreateProvider();
      return;
    }
    const [itemKind, itemId] = id.split(':');
    if (itemKind === 'plugin' && itemId) {
      updatePlugin.mutate({ pluginId: itemId, input: { enabled: true } });
    }
    if (itemKind === 'provider' && itemId) {
      updateProvider.mutate({ providerId: itemId, input: { enabled: true } });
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
    if (itemKind === 'provider' && itemId) {
      updateProvider.mutate({ providerId: itemId, input: { enabled: false } });
    }
  };

  const handleSettings = (id: string) => {
    if (id === 'github:connection') {
      setRepositoryDialogOpen(true);
      return;
    }
    const [itemKind, itemId] = id.split(':');
    if (itemKind !== 'provider' || !itemId) return;
    const provider = (providers.data ?? []).find((row) => row.id === itemId) ?? null;
    setEditingProvider(provider);
    setProviderDialogOpen(true);
  };

  const selectedRepository =
    repositories.find((repository) => repository.id === repositoryId) ?? repositories[0];

  const clearFilters = () => {
    setQuery('');
    setKind('all');
    setRepositoryId('all');
  };

  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-6 flex shrink-0 items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">Customize</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            Manage source control, model providers, secrets, and runtime integrations.
          </p>
        </div>
        <Button type="button" size="sm" onClick={openCreateProvider}>
          <PlusIcon className="size-3.5" />
          Add provider
        </Button>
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
            placeholder="Search plugins, skills, MCPs..."
            aria-label="Search plugins, skills, and MCPs"
            className="border-border/70 bg-card h-10 rounded-xl pl-9 text-[13px] shadow-none"
          />
        </div>

        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <SegmentedControl
              value={scope}
              options={scopeOptions}
              onChange={setScope}
              ariaLabel="Integration scope"
            />

            <Select value={repositoryId} onValueChange={(value) => setRepositoryId(value ?? 'all')}>
              <SelectTrigger
                size="default"
                className="border-border/70 bg-card h-9 min-w-[9.5rem] rounded-lg px-2.5 text-[13px]"
              >
                <FolderIcon className="text-muted-foreground size-3.5 shrink-0" />
                <span className="truncate">{selectedRepository?.label}</span>
              </SelectTrigger>
              <SelectContent align="start">
                {repositories.map((repository) => (
                  <SelectItem key={repository.id} value={repository.id}>
                    {repository.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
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
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-8">
        {projects.isError ||
        plugins.isError ||
        providers.isError ||
        secrets.isError ||
        github.isError ? (
          <p role="alert" className="text-destructive mb-4 text-sm">
            Integrations are unavailable while the Vora API is offline.
          </p>
        ) : null}
        {hasResults ? (
          <>
            <IntegrationSection
              title="Added"
              groups={addedGroups}
              onDisconnect={handleDisconnect}
              onSettings={handleSettings}
            />
            <IntegrationSection
              title="Discover"
              groups={discoverGroups}
              onConnect={handleConnect}
            />
          </>
        ) : (
          <Empty className="border-border/60 bg-card/40 mt-2 border border-dashed py-14">
            <EmptyHeader>
              <EmptyTitle>No integrations found</EmptyTitle>
              <EmptyDescription>
                Add a model provider with your own credentials, or clear filters.
              </EmptyDescription>
            </EmptyHeader>
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={openCreateProvider}>
                Add provider
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            </div>
          </Empty>
        )}
      </div>

      <ProviderByokDialog
        open={providerDialogOpen}
        onOpenChange={setProviderDialogOpen}
        provider={editingProvider}
      />
      {repositoryDialogOpen ? (
        <ProjectConfigDialog open onOpenChange={setRepositoryDialogOpen} />
      ) : null}
    </div>
  );
}
