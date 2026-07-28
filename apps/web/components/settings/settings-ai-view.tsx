'use client';

import { ArrowClockwiseIcon, CpuIcon, PlusIcon } from '@phosphor-icons/react';
import { useState } from 'react';

import { ProviderByokDialog } from '@/components/customize/provider-byok-dialog';
import { SettingsPageHeader } from '@/components/settings/settings-page-header';
import { Button } from '@/components/ui/button';
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty';
import { Skeleton } from '@/components/ui/skeleton';
import { useModels, useProviders, useRefreshProviderModels } from '@/lib/api/hooks';
import type { Provider } from '@/lib/api/types';
import { cn } from '@/lib/utils';

function providerTypeLabel(type: Provider['providerType']): string {
  return type.replaceAll('_', ' ');
}

function ProviderCard({
  provider,
  onEdit,
}: {
  provider: Provider;
  onEdit: (provider: Provider) => void;
}) {
  const refreshModels = useRefreshProviderModels();

  return (
    <div className="border-border bg-card flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <div className="bg-muted flex size-9 shrink-0 items-center justify-center rounded-lg">
          <CpuIcon className="size-5" weight="regular" />
        </div>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium leading-none">{provider.name}</p>
            <span
              className={cn(
                'inline-flex items-center rounded-full px-1.5 py-0.5 text-[11px] font-medium leading-none',
                provider.enabled
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : 'bg-muted text-muted-foreground',
              )}
            >
              {provider.enabled ? 'Enabled' : 'Disabled'}
            </span>
          </div>
          <p className="text-muted-foreground mt-1.5 truncate text-[13px] capitalize leading-none">
            {providerTypeLabel(provider.providerType)}
            {provider.hasApiKey ? ' · key configured' : ' · no key'}
            {typeof provider.modelCount === 'number' ? ` · ${provider.modelCount} models` : ''}
          </p>
          {provider.baseUrl ? (
            <p className="text-muted-foreground/80 mt-1 truncate text-xs leading-none">
              {provider.baseUrl}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 pl-12 sm:pl-0">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:text-foreground"
          disabled={refreshModels.isPending}
          onClick={() => refreshModels.mutate(provider.id)}
        >
          <ArrowClockwiseIcon
            className={cn('size-3.5', refreshModels.isPending && 'animate-spin')}
          />
          {refreshModels.isPending ? 'Refreshing' : 'Refresh models'}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => onEdit(provider)}>
          Configure
        </Button>
      </div>
    </div>
  );
}

export function SettingsAiView() {
  const providers = useProviders();
  const models = useModels();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null);

  const openCreate = () => {
    setEditingProvider(null);
    setDialogOpen(true);
  };

  const openEdit = (provider: Provider) => {
    setEditingProvider(provider);
    setDialogOpen(true);
  };

  const items = providers.data ?? [];
  const availableModels = models.data ?? [];

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <SettingsPageHeader
          className="mb-0"
          title="AI & Providers"
          description="Bring your own model keys. Vora discovers each provider's models and uses them for tasks. Keys are encrypted at rest."
        />
        <Button type="button" size="sm" className="shrink-0" onClick={openCreate}>
          <PlusIcon className="size-3.5" />
          Add provider
        </Button>
      </div>

      {providers.isError ? (
        <p role="alert" className="text-destructive mb-4 text-sm">
          Providers are unavailable while the Vora API is offline.
        </p>
      ) : null}

      {providers.isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-[76px] w-full rounded-xl" />
          <Skeleton className="h-[76px] w-full rounded-xl" />
        </div>
      ) : items.length > 0 ? (
        <>
          <div className="space-y-2">
            {items.map((provider) => (
              <ProviderCard key={provider.id} provider={provider} onEdit={openEdit} />
            ))}
          </div>
          <p className="text-muted-foreground mt-4 text-xs">
            {availableModels.length > 0
              ? `${availableModels.length} model${availableModels.length === 1 ? '' : 's'} available across enabled providers.`
              : 'No models discovered yet. Configure a provider and refresh its models.'}
          </p>
        </>
      ) : (
        <Empty className="border-border/60 bg-card/40 border border-dashed py-14">
          <EmptyHeader>
            <EmptyTitle>No model providers yet</EmptyTitle>
            <EmptyDescription>
              Connect OpenAI, Anthropic, Google Gemini, Ollama, or an OpenAI-compatible gateway to
              run tasks with your own key.
            </EmptyDescription>
          </EmptyHeader>
          <Button type="button" size="sm" onClick={openCreate}>
            <PlusIcon className="size-3.5" />
            Add provider
          </Button>
        </Empty>
      )}

      <ProviderByokDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        provider={editingProvider}
      />
    </div>
  );
}
