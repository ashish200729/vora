'use client';

import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  useAutomationExecutions,
  useAutomations,
  useCreateAutomation,
  useDeleteAutomation,
  useProjects,
  useRunAutomation,
  useUpdateAutomation,
} from '@/lib/api/hooks';

export function AutomationsView() {
  const projects = useProjects();
  const automations = useAutomations();
  const createAutomation = useCreateAutomation();
  const updateAutomation = useUpdateAutomation();
  const deleteAutomation = useDeleteAutomation();
  const runAutomation = useRunAutomation();
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const projectId = selectedProjectId || projects.data?.[0]?.id || '';
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const executions = useAutomationExecutions(selectedId);

  const create = async () => {
    if (!projectId || !name.trim() || !prompt.trim()) return;
    setError(null);
    try {
      const automation = await createAutomation.mutateAsync({
        projectId,
        name: name.trim(),
        trigger: 'manual',
        taskTemplate: { title: name.trim(), prompt: prompt.trim(), mode: 'build' },
      });
      setName('');
      setPrompt('');
      setSelectedId(automation.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Automation could not be created');
    }
  };

  return (
    <div className="mx-auto flex h-full w-full max-w-5xl flex-col px-4 py-6 sm:px-6 sm:py-8">
      <header className="mb-6 shrink-0">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">Automations</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Create recurring task templates and run them on demand.
        </p>
      </header>

      <div className="grid min-h-0 flex-1 gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-h-0 space-y-5 overflow-y-auto">
          <section className="border-border/60 bg-card rounded-xl border p-4">
            <h2 className="mb-3 text-sm font-medium">New automation</h2>
            <div className="space-y-3">
              <Select
                value={projectId}
                onValueChange={(value) => setSelectedProjectId(value ?? '')}
              >
                <SelectTrigger>
                  {projects.data?.find((project) => project.id === projectId)?.slug ??
                    'Select project'}
                </SelectTrigger>
                <SelectContent>
                  {(projects.data ?? []).map((project) => (
                    <SelectItem key={project.id} value={project.id}>
                      {project.slug}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="Automation name"
              />
              <Textarea
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder="Task prompt"
                rows={4}
              />
              <div className="flex justify-end">
                <Button
                  onClick={() => void create()}
                  disabled={
                    !projectId || !name.trim() || !prompt.trim() || createAutomation.isPending
                  }
                >
                  Create automation
                </Button>
              </div>
              {error ? (
                <p role="alert" className="text-destructive text-xs">
                  {error}
                </p>
              ) : null}
            </div>
          </section>

          <section className="space-y-3">
            {(automations.data ?? []).map((automation) => (
              <article
                key={automation.id}
                className="border-border/60 hover:bg-muted/20 rounded-xl border p-4"
              >
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    className="min-w-0 flex-1 text-left"
                    onClick={() => setSelectedId(automation.id)}
                  >
                    <div className="flex items-center gap-2">
                      <h2 className="truncate text-sm font-medium">{automation.name}</h2>
                      <Badge variant={automation.enabled ? 'secondary' : 'outline'}>
                        {automation.enabled ? 'enabled' : 'disabled'}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground mt-1 text-xs">
                      {automation.trigger.replaceAll('_', ' ')}
                      {automation.lastRunAt
                        ? ` · last run ${new Date(automation.lastRunAt).toLocaleString()}`
                        : ''}
                    </p>
                  </button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      updateAutomation.mutate({
                        id: automation.id,
                        input: { enabled: !automation.enabled },
                      })
                    }
                  >
                    {automation.enabled ? 'Disable' : 'Enable'}
                  </Button>
                  <Button
                    size="sm"
                    disabled={!automation.enabled || runAutomation.isPending}
                    onClick={() => runAutomation.mutate(automation.id)}
                  >
                    Run now
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => deleteAutomation.mutate(automation.id)}
                  >
                    Delete
                  </Button>
                </div>
              </article>
            ))}
            {automations.isError ? (
              <p role="alert" className="text-destructive text-sm">
                Automations are unavailable while the API is offline.
              </p>
            ) : null}
            {automations.isSuccess && automations.data.length === 0 ? (
              <p className="text-muted-foreground py-8 text-center text-sm">No automations yet.</p>
            ) : null}
          </section>
        </div>

        <aside className="border-border/60 min-h-0 overflow-y-auto rounded-xl border p-4">
          <h2 className="mb-3 text-sm font-medium">Execution history</h2>
          {!selectedId ? (
            <p className="text-muted-foreground text-xs">Select an automation to see its runs.</p>
          ) : (
            <div className="space-y-3">
              {(executions.data ?? []).map((execution) => (
                <div key={execution.id} className="border-border/60 rounded-lg border p-3">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant="outline">{execution.status}</Badge>
                    <span className="text-muted-foreground text-[11px]">
                      {new Date(execution.createdAt).toLocaleString()}
                    </span>
                  </div>
                  {execution.error ? (
                    <p className="text-destructive mt-2 text-xs">{execution.error}</p>
                  ) : null}
                </div>
              ))}
              {executions.isSuccess && executions.data.length === 0 ? (
                <p className="text-muted-foreground text-xs">No executions yet.</p>
              ) : null}
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
