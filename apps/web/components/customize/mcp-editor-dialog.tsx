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
import { ApiError } from '@/lib/api/client';
import { useCreatePlugin, useDeletePlugin, useUpdatePlugin } from '@/lib/api/hooks';
import type { Plugin } from '@/lib/api/types';

interface McpEditorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plugin?: Plugin | null;
}

type Transport = Plugin['type'];

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return fallback;
}

function McpEditorForm({ plugin, onClose }: { plugin?: Plugin | null; onClose: () => void }) {
  const createPlugin = useCreatePlugin();
  const updatePlugin = useUpdatePlugin();
  const deletePlugin = useDeletePlugin();

  const nameId = useId();
  const transportId = useId();
  const endpointId = useId();
  const commandId = useId();
  const argsId = useId();

  const [name, setName] = useState(plugin?.name ?? '');
  const [transport, setTransport] = useState<Transport>(plugin?.type ?? 'mcp_http');
  const [endpoint, setEndpoint] = useState(plugin?.endpoint ?? '');
  const [command, setCommand] = useState(plugin?.command ?? '');
  const [args, setArgs] = useState((plugin?.args ?? []).map((value) => String(value)).join(' '));
  const [error, setError] = useState<string | null>(null);

  const isStdio = transport === 'mcp_stdio';
  const busy = createPlugin.isPending || updatePlugin.isPending || deletePlugin.isPending;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Give the MCP server a name.');
      return;
    }
    if (isStdio && !command.trim()) {
      setError('A stdio MCP server needs a command.');
      return;
    }
    if (!isStdio && !endpoint.trim()) {
      setError('An HTTP MCP server needs an endpoint URL.');
      return;
    }

    const payload = {
      name: trimmedName,
      type: transport,
      endpoint: isStdio ? null : endpoint.trim(),
      command: isStdio ? command.trim() : null,
      args: isStdio ? args.trim().split(/\s+/).filter(Boolean) : [],
    };

    try {
      if (plugin) {
        await updatePlugin.mutateAsync({ pluginId: plugin.id, input: payload });
      } else {
        await createPlugin.mutateAsync({ ...payload, enabled: true });
      }
      onClose();
    } catch (mutationError) {
      setError(errorMessage(mutationError, 'Could not save the MCP server.'));
    }
  };

  const handleDelete = async () => {
    if (!plugin) return;
    setError(null);
    try {
      await deletePlugin.mutateAsync(plugin.id);
      onClose();
    } catch (mutationError) {
      setError(errorMessage(mutationError, 'Could not remove the MCP server.'));
    }
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
      <DialogHeader>
        <DialogTitle>{plugin ? 'Edit MCP server' : 'Add MCP server'}</DialogTitle>
        <DialogDescription>
          Connect a Model Context Protocol server to expose its tools to Vora during tasks.
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={nameId}>Name</Label>
        <Input
          id={nameId}
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="e.g. Filesystem tools"
          autoFocus
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={transportId}>Transport</Label>
        <NativeSelect
          id={transportId}
          value={transport}
          onChange={(event) => setTransport(event.target.value as Transport)}
        >
          <NativeSelectOption value="mcp_http">HTTP (endpoint URL)</NativeSelectOption>
          <NativeSelectOption value="mcp_stdio">stdio (local command)</NativeSelectOption>
        </NativeSelect>
      </div>

      {isStdio ? (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={commandId}>Command</Label>
            <Input
              id={commandId}
              value={command}
              onChange={(event) => setCommand(event.target.value)}
              placeholder="e.g. npx"
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={argsId}>Arguments</Label>
            <Input
              id={argsId}
              value={args}
              onChange={(event) => setArgs(event.target.value)}
              placeholder="e.g. -y @modelcontextprotocol/server-filesystem"
            />
          </div>
        </>
      ) : (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={endpointId}>Endpoint URL</Label>
          <Input
            id={endpointId}
            type="url"
            value={endpoint}
            onChange={(event) => setEndpoint(event.target.value)}
            placeholder="https://example.com/mcp"
          />
        </div>
      )}

      {error ? (
        <p role="alert" className="text-destructive text-xs">
          {error}
        </p>
      ) : null}

      <DialogFooter className="sm:justify-between">
        {plugin ? (
          <Button
            type="button"
            variant="ghost"
            className="text-destructive hover:text-destructive"
            onClick={handleDelete}
            disabled={busy}
          >
            Remove
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            {plugin ? 'Save' : 'Add server'}
          </Button>
        </div>
      </DialogFooter>
    </form>
  );
}

export function McpEditorDialog({ open, onOpenChange, plugin }: McpEditorDialogProps) {
  const formKey = `${plugin?.id ?? 'new'}:${open ? 'open' : 'closed'}`;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" showCloseButton>
        <McpEditorForm key={formKey} plugin={plugin} onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}
