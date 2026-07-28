'use client';

import { useId, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { ApiError } from '@/lib/api/client';
import {
  useCreateProvider,
  useDeleteProvider,
  useRefreshProviderModels,
  useTestProvider,
  useUpdateProvider,
} from '@/lib/api/hooks';
import type { Provider } from '@/lib/api/types';

export interface ProviderByokDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  provider?: Provider | null;
}

type ConfigurableProviderType = Exclude<Provider['providerType'], 'fake'>;

interface ProviderPreset {
  type: ConfigurableProviderType;
  label: string;
  name: string;
  baseUrl: string;
  requiresApiKey: boolean;
  baseUrlRequired: boolean;
}

const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    type: 'openai',
    label: 'OpenAI',
    name: 'OpenAI',
    baseUrl: '',
    requiresApiKey: true,
    baseUrlRequired: false,
  },
  {
    type: 'anthropic',
    label: 'Anthropic',
    name: 'Anthropic',
    baseUrl: '',
    requiresApiKey: true,
    baseUrlRequired: false,
  },
  {
    type: 'google',
    label: 'Google Gemini',
    name: 'Google Gemini',
    baseUrl: '',
    requiresApiKey: true,
    baseUrlRequired: false,
  },
  {
    type: 'openai_compatible',
    label: 'OpenAI compatible',
    name: 'OpenAI Compatible',
    baseUrl: 'https://api.openai.com/v1',
    requiresApiKey: true,
    baseUrlRequired: true,
  },
  {
    type: 'ollama',
    label: 'Ollama',
    name: 'Ollama',
    baseUrl: 'http://127.0.0.1:11434',
    requiresApiKey: false,
    baseUrlRequired: false,
  },
];

interface ProviderFormState {
  providerType: Provider['providerType'];
  name: string;
  baseUrl: string;
  apiKey: string;
  enabled: boolean;
}

function preset(type: Provider['providerType']): ProviderPreset | undefined {
  return PROVIDER_PRESETS.find((item) => item.type === type);
}

function initialForm(provider?: Provider | null): ProviderFormState {
  const selected = preset(provider?.providerType ?? 'openai');
  return {
    providerType: provider?.providerType ?? 'openai',
    name: provider?.name ?? selected?.name ?? 'Model provider',
    baseUrl: provider?.baseUrl ?? selected?.baseUrl ?? '',
    apiKey: '',
    enabled: provider?.enabled ?? true,
  };
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError
    ? error.message
    : error instanceof Error
      ? error.message
      : fallback;
}

export function ProviderByokDialog({ open, onOpenChange, provider }: ProviderByokDialogProps) {
  const formKey = `${provider?.id ?? 'new'}:${open ? 'open' : 'closed'}`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" showCloseButton>
        <ProviderByokForm key={formKey} provider={provider} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function ProviderByokForm({
  provider,
  onClose,
}: {
  provider?: Provider | null;
  onClose: () => void;
}) {
  const isEdit = Boolean(provider);
  const createProvider = useCreateProvider();
  const updateProvider = useUpdateProvider();
  const deleteProvider = useDeleteProvider();
  const testProvider = useTestProvider();
  const refreshModels = useRefreshProviderModels();
  const [form, setForm] = useState(() => initialForm(provider));
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [modelCount, setModelCount] = useState<number | null>(provider?.modelCount ?? null);
  const typeId = useId();
  const nameId = useId();
  const baseUrlId = useId();
  const apiKeyId = useId();
  const selectedPreset = preset(form.providerType);

  const busy =
    createProvider.isPending ||
    updateProvider.isPending ||
    deleteProvider.isPending ||
    testProvider.isPending ||
    refreshModels.isPending;

  const changeType = (providerType: ConfigurableProviderType) => {
    const next = preset(providerType);
    setForm((current) => ({
      ...current,
      providerType,
      name:
        !current.name.trim() || PROVIDER_PRESETS.some((item) => item.name === current.name)
          ? (next?.name ?? current.name)
          : current.name,
      baseUrl: next?.baseUrl ?? '',
    }));
    setError(null);
    setStatus(null);
  };

  const save = async () => {
    setError(null);
    setStatus(null);
    try {
      if (!form.name.trim()) throw new Error('Display name is required');
      if (selectedPreset?.baseUrlRequired && !form.baseUrl.trim()) {
        throw new Error('Base URL is required for this provider');
      }
      if (!isEdit && selectedPreset?.requiresApiKey && !form.apiKey.trim()) {
        throw new Error('API key is required for this provider');
      }

      const input = {
        name: form.name.trim(),
        providerType: form.providerType,
        baseUrl: form.baseUrl.trim() || null,
        enabled: form.enabled,
        discoverModels: true,
        ...(form.apiKey.trim() ? { apiKey: form.apiKey.trim() } : {}),
      };
      const saved = isEdit
        ? await updateProvider.mutateAsync({ providerId: provider!.id, input })
        : await createProvider.mutateAsync(input);

      setModelCount(saved.modelCount ?? 0);
      setForm((current) => ({ ...current, apiKey: '' }));
      setStatus(
        saved.modelCount
          ? `Saved and discovered ${saved.modelCount} model${saved.modelCount === 1 ? '' : 's'}.`
          : 'Saved. Test the connection or refresh the model catalog.',
      );
      if (!isEdit) onClose();
    } catch (caught) {
      setError(errorMessage(caught, 'Provider could not be saved'));
    }
  };

  const test = async () => {
    if (!provider) return;
    setError(null);
    setStatus(null);
    try {
      const result = await testProvider.mutateAsync(provider.id);
      if (!result.ok) throw new Error(result.message ?? 'Connection failed');
      setStatus('Connection successful.');
    } catch (caught) {
      setError(errorMessage(caught, 'Connection test failed'));
    }
  };

  const refresh = async () => {
    if (!provider) return;
    setError(null);
    setStatus(null);
    try {
      const models = await refreshModels.mutateAsync(provider.id);
      setModelCount(models.filter((model) => model.enabled).length);
      setStatus(
        `Refreshed ${models.length} model${models.length === 1 ? '' : 's'} from the provider.`,
      );
    } catch (caught) {
      setError(errorMessage(caught, 'Model refresh failed'));
    }
  };

  const remove = async () => {
    if (!provider) return;
    setError(null);
    try {
      await deleteProvider.mutateAsync(provider.id);
      onClose();
    } catch (caught) {
      setError(errorMessage(caught, 'Provider could not be deleted'));
    }
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{isEdit ? `Configure ${provider?.name}` : 'Add model provider'}</DialogTitle>
        <DialogDescription>
          Credentials are encrypted before storage. Model discovery happens from the API service,
          never from the browser.
        </DialogDescription>
      </DialogHeader>

      <div className="grid gap-3 py-1">
        <div className="grid gap-1.5">
          <Label htmlFor={typeId}>Provider</Label>
          <NativeSelect
            id={typeId}
            className="w-full"
            value={form.providerType}
            disabled={busy || isEdit}
            onChange={(event) => changeType(event.target.value as ConfigurableProviderType)}
          >
            {form.providerType === 'fake' ? (
              <NativeSelectOption value="fake">Development fake provider</NativeSelectOption>
            ) : null}
            {PROVIDER_PRESETS.map((item) => (
              <NativeSelectOption key={item.type} value={item.type}>
                {item.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {isEdit ? (
            <p className="text-muted-foreground text-[11px]">
              Provider type is fixed after creation to protect the existing model catalog.
            </p>
          ) : null}
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor={nameId}>Display name</Label>
          <Input
            id={nameId}
            value={form.name}
            onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))}
            placeholder="Production models"
            disabled={busy}
          />
        </div>

        {form.providerType !== 'fake' ? (
          <div className="grid gap-1.5">
            <Label htmlFor={baseUrlId}>
              Base URL {selectedPreset?.baseUrlRequired ? '' : '(optional)'}
            </Label>
            <Input
              id={baseUrlId}
              value={form.baseUrl}
              onChange={(event) =>
                setForm((current) => ({ ...current, baseUrl: event.target.value }))
              }
              placeholder={selectedPreset?.baseUrl || 'Use the provider default'}
              disabled={busy}
              inputMode="url"
              autoComplete="url"
            />
            <p className="text-muted-foreground text-[11px] leading-snug">
              OpenAI-compatible host URLs receive <code>/v1</code> automatically. Explicit paths are
              preserved.
            </p>
          </div>
        ) : null}

        {form.providerType !== 'fake' && form.providerType !== 'ollama' ? (
          <div className="grid gap-1.5">
            <Label htmlFor={apiKeyId}>
              API key {isEdit ? '(leave blank to keep the current key)' : ''}
            </Label>
            <Input
              id={apiKeyId}
              type="password"
              value={form.apiKey}
              onChange={(event) =>
                setForm((current) => ({ ...current, apiKey: event.target.value }))
              }
              placeholder={isEdit && provider?.hasApiKey ? '••••••••••••' : 'Paste API key'}
              disabled={busy}
              autoComplete="new-password"
              spellCheck={false}
            />
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
          <div>
            <p className="text-sm font-medium">Enabled</p>
            <p className="text-muted-foreground text-[11px]">
              Only enabled providers appear in the model picker.
            </p>
          </div>
          <Switch
            checked={form.enabled}
            onCheckedChange={(enabled) => setForm((current) => ({ ...current, enabled }))}
            disabled={busy}
          />
        </div>

        {modelCount !== null ? (
          <p className="text-muted-foreground text-xs">
            Available models: <span className="text-foreground font-medium">{modelCount}</span>
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-destructive text-xs">
            {error}
          </p>
        ) : null}
        {status && !error ? (
          <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">
            {status}
          </p>
        ) : null}
      </div>

      <DialogFooter className="gap-2 sm:justify-between">
        <div className="flex flex-wrap gap-2">
          {isEdit ? (
            <>
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={test}>
                Test connection
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={refresh}>
                Refresh models
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-destructive"
                disabled={busy}
                onClick={remove}
              >
                Delete
              </Button>
            </>
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={busy} onClick={save}>
            {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Add provider'}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}
