'use client';

import {
  CheckCircleIcon,
  CircleNotchIcon,
  FileCodeIcon,
  GitBranchIcon,
  TerminalWindowIcon,
  WarningCircleIcon,
  XCircleIcon,
} from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

import { ChatComposer } from '@/components/chat/composer/chat-composer';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { AUTO_MODEL_ID, useChatComposer } from '@/hooks/use-chat-composer';
import { createIdempotencyKey } from '@/lib/api/client';
import {
  apiKeys,
  useAddMessage,
  useCreateRun,
  usePendingApproval,
  useProject,
  useRunAction,
  useTask,
  useTaskArtifacts,
  useTaskMessages,
  useTaskRuns,
} from '@/lib/api/hooks';
import { subscribeToRunEvents } from '@/lib/api/sse';
import type { RunEvent } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import type { ChatSubmitPayload } from '@/types/chat';

const terminalStates = new Set(['completed', 'failed', 'cancelled']);

interface ActivityItem {
  id: string;
  kind: 'working' | 'success' | 'error' | 'file' | 'verification';
  title: string;
  detail?: string;
}

function payloadString(payload: Record<string, unknown>, key: string): string | undefined {
  const value = payload[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function activityItem(event: RunEvent, index: number): ActivityItem | null {
  const id = `${event.type}-${index}`;
  const toolName = payloadString(event.payload, 'toolName')?.replaceAll('_', ' ');
  if (event.type === 'tool.started') {
    return { id, kind: 'working', title: toolName ? `Running ${toolName}` : 'Running a tool' };
  }
  if (event.type === 'tool.completed') {
    const duration = event.payload.durationMs;
    return {
      id,
      kind: 'success',
      title: toolName ? `Finished ${toolName}` : 'Tool completed',
      detail:
        payloadString(event.payload, 'outputSummary') ??
        (typeof duration === 'number' ? `${Math.max(1, Math.round(duration))} ms` : undefined),
    };
  }
  if (event.type === 'tool.failed') {
    return {
      id,
      kind: 'error',
      title: toolName ? `${toolName} failed` : 'Tool failed',
      detail: payloadString(event.payload, 'message'),
    };
  }
  if (event.type === 'file.changed') {
    const change = payloadString(event.payload, 'changeType') ?? 'changed';
    return {
      id,
      kind: 'file',
      title: `${change.charAt(0).toUpperCase()}${change.slice(1)} a file`,
      detail: payloadString(event.payload, 'path'),
    };
  }
  if (event.type === 'test.started') {
    return {
      id,
      kind: 'working',
      title: 'Running verification',
      detail: payloadString(event.payload, 'command'),
    };
  }
  if (event.type === 'test.completed') {
    const passed = event.payload.passed === true;
    return {
      id,
      kind: passed ? 'success' : 'error',
      title: passed ? 'Verification passed' : 'Verification failed',
      detail: payloadString(event.payload, 'summary') ?? payloadString(event.payload, 'command'),
    };
  }
  if (event.type === 'verification.completed') {
    const outcome = payloadString(event.payload, 'outcome')?.replaceAll('_', ' ');
    return {
      id,
      kind: 'verification',
      title: outcome ? `Verification ${outcome}` : 'Verification completed',
      detail: payloadString(event.payload, 'explanation'),
    };
  }
  if (event.type === 'run.status_changed' && payloadString(event.payload, 'message')) {
    return {
      id,
      kind: 'working',
      title: payloadString(event.payload, 'message')!,
    };
  }
  return null;
}

function stateTone(state: string): string {
  if (state === 'completed') return 'border-emerald-500/30 text-emerald-600 dark:text-emerald-400';
  if (state === 'failed' || state === 'cancelled') return 'border-destructive/30 text-destructive';
  if (state === 'awaiting_approval' || state === 'awaiting_input')
    return 'border-amber-500/30 text-amber-700 dark:text-amber-400';
  return 'border-sky-500/25 text-sky-700 dark:text-sky-400';
}

export function TaskConversation({ taskId }: { taskId: string }) {
  const queryClient = useQueryClient();
  const task = useTask(taskId);
  const project = useProject(task.data?.projectId);
  const messages = useTaskMessages(taskId);
  const runs = useTaskRuns(taskId);
  const artifacts = useTaskArtifacts(taskId);
  const addMessage = useAddMessage(taskId);
  const createRun = useCreateRun(taskId);
  const runAction = useRunAction(taskId);
  const [events, setEvents] = useState<RunEvent[]>([]);
  const [actionError, setActionError] = useState<string | null>(null);
  const latestRun = runs.data?.[0];
  const pendingApproval = usePendingApproval(
    latestRun?.state === 'awaiting_approval' ? latestRun.id : null,
  );

  useEffect(() => {
    if (!latestRun || terminalStates.has(latestRun.state)) return;
    const subscription = subscribeToRunEvents(latestRun.id, {
      onEvent: (event) => {
        setEvents((current) => [...current.slice(-99), event]);
        void queryClient.invalidateQueries({ queryKey: apiKeys.runs(taskId) });
        void queryClient.invalidateQueries({ queryKey: apiKeys.messages(taskId) });
        void queryClient.invalidateQueries({ queryKey: apiKeys.artifacts(taskId) });
      },
    });
    return subscription.close;
  }, [latestRun, queryClient, taskId]);

  const handleFollowUp = async (payload: ChatSubmitPayload) => {
    setActionError(null);
    try {
      await addMessage.mutateAsync({ content: payload.message, role: 'user' });
      await createRun.mutateAsync({
        input: {
          providerModelId: payload.modelId === AUTO_MODEL_ID ? undefined : payload.modelId,
          metadata: {
            pluginIds: payload.pluginIds,
            skillIds: payload.skillIds,
          },
        },
        idempotencyKey: createIdempotencyKey('follow-up'),
      });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Follow-up failed');
      throw error;
    }
  };
  const composer = useChatComposer({
    initialRepositoryId: task.data?.projectId,
    initialModelId: latestRun?.providerModelId ?? AUTO_MODEL_ID,
    onSubmit: handleFollowUp,
  });

  const activity = useMemo(
    () =>
      events
        .filter((event) => event.runId === latestRun?.id)
        .map(activityItem)
        .filter((item): item is ActivityItem => Boolean(item))
        .slice(-12),
    [events, latestRun?.id],
  );

  if (task.isLoading) {
    return (
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-8">
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="ml-auto h-20 w-1/2" />
        <Skeleton className="h-28 w-full" />
      </div>
    );
  }
  if (task.isError || !task.data) {
    return (
      <div className="text-destructive p-8 text-sm">
        This conversation could not be loaded. Check the API connection.
      </div>
    );
  }

  const act = async (action: 'cancel' | 'retry' | 'approve' | 'reject' | 'publish') => {
    if (!latestRun) return;
    setActionError(null);
    try {
      await runAction.mutateAsync({ runId: latestRun.id, action });
    } catch (error) {
      setActionError(error instanceof Error ? error.message : `${action} failed`);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="border-border/60 flex shrink-0 items-center gap-3 border-b px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-medium">{task.data.title}</h1>
          <div className="text-muted-foreground mt-1 flex min-w-0 items-center gap-1.5 text-xs">
            <GitBranchIcon className="size-3.5 shrink-0" />
            <span className="truncate">
              {project.data?.name ??
                (task.data.projectId ? 'Loading repository…' : 'No repository')}
            </span>
            {latestRun?.branchName ? (
              <>
                <span aria-hidden>·</span>
                <span className="truncate font-mono text-[11px]">{latestRun.branchName}</span>
              </>
            ) : null}
          </div>
        </div>
        {latestRun ? (
          <Badge variant="outline" className={stateTone(latestRun.state)}>
            {latestRun.state.replaceAll('_', ' ')}
          </Badge>
        ) : null}
        {latestRun && !terminalStates.has(latestRun.state) ? (
          <Button size="sm" variant="outline" onClick={() => void act('cancel')}>
            Cancel
          </Button>
        ) : null}
        {latestRun && ['failed', 'cancelled'].includes(latestRun.state) ? (
          <Button size="sm" variant="outline" onClick={() => void act('retry')}>
            Retry
          </Button>
        ) : null}
        {latestRun?.state === 'publishing' ? (
          <Button size="sm" variant="outline" onClick={() => void act('publish')}>
            Publish
          </Button>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-8">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
          {(messages.data ?? []).map((message) => {
            if (message.role === 'tool_activity') return null;
            if (message.role === 'user') {
              return (
                <article
                  key={message.id}
                  className="bg-muted ml-auto max-w-[82%] rounded-2xl rounded-br-md px-4 py-3"
                >
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">{message.content}</p>
                </article>
              );
            }
            if (message.role === 'error') {
              return (
                <article
                  key={message.id}
                  className="border-destructive/30 bg-destructive/5 text-destructive rounded-xl border px-4 py-3"
                >
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">{message.content}</p>
                </article>
              );
            }
            return (
              <article
                key={message.id}
                className={cn(
                  'max-w-[95%]',
                  message.role === 'agent_progress' || message.role === 'system'
                    ? 'text-muted-foreground border-l-2 pl-3'
                    : 'py-1',
                )}
              >
                {message.role === 'agent_final' ? (
                  <p className="text-muted-foreground mb-2 text-xs font-medium">Vora</p>
                ) : null}
                <p className="whitespace-pre-wrap text-sm leading-7">{message.content}</p>
              </article>
            );
          })}

          {activity.length > 0 ? (
            <section className="border-border/60 bg-card/40 rounded-xl border p-4">
              <h2 className="mb-3 text-xs font-medium">Run activity</h2>
              <div className="space-y-3">
                {activity.map((item) => (
                  <div key={item.id} className="flex gap-2.5 text-xs">
                    <div className="mt-0.5">
                      {item.kind === 'working' ? (
                        <CircleNotchIcon className="size-3.5 text-sky-500" />
                      ) : item.kind === 'error' ? (
                        <XCircleIcon className="text-destructive size-3.5" weight="fill" />
                      ) : item.kind === 'file' ? (
                        <FileCodeIcon className="text-muted-foreground size-3.5" />
                      ) : item.kind === 'verification' ? (
                        <TerminalWindowIcon className="text-muted-foreground size-3.5" />
                      ) : (
                        <CheckCircleIcon
                          className="size-3.5 text-emerald-600 dark:text-emerald-400"
                          weight="fill"
                        />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-foreground">{item.title}</p>
                      {item.detail ? (
                        <p className="text-muted-foreground mt-0.5 truncate font-mono text-[11px]">
                          {item.detail}
                        </p>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          {(artifacts.data ?? []).length > 0 ? (
            <section className="border-border/60 rounded-xl border p-4">
              <h2 className="mb-2 text-xs font-medium">Output</h2>
              {(artifacts.data ?? []).map((artifact) => (
                <div key={artifact.id} className="flex items-center justify-between py-1 text-xs">
                  <span>{artifact.name}</span>
                  <Badge variant="secondary">{artifact.type.replaceAll('_', ' ')}</Badge>
                </div>
              ))}
            </section>
          ) : null}

          {latestRun?.state === 'awaiting_approval' ? (
            <section className="border-border bg-muted/40 rounded-xl border p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="mb-1 flex items-center gap-2">
                    <h2 className="text-sm font-medium">Approval required</h2>
                    {pendingApproval.data ? (
                      <Badge variant="outline">{pendingApproval.data.riskLevel} risk</Badge>
                    ) : null}
                  </div>
                  <p className="text-muted-foreground max-w-2xl text-sm">
                    {pendingApproval.data?.summary ??
                      (pendingApproval.isError
                        ? 'The approval details could not be loaded.'
                        : 'Loading approval details…')}
                  </p>
                </div>
                <div className="flex shrink-0 gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={runAction.isPending}
                    onClick={() => void act('reject')}
                  >
                    Reject
                  </Button>
                  <Button
                    size="sm"
                    disabled={runAction.isPending || !pendingApproval.data}
                    onClick={() => void act('approve')}
                  >
                    Approve and resume
                  </Button>
                </div>
              </div>
            </section>
          ) : null}

          {latestRun?.errorMessage ? (
            <div
              role="alert"
              className="border-destructive/30 bg-destructive/5 text-destructive flex gap-2 rounded-xl border px-4 py-3 text-sm"
            >
              <WarningCircleIcon className="mt-0.5 size-4 shrink-0" />
              <p>{latestRun.errorMessage}</p>
            </div>
          ) : null}
          {actionError ? (
            <p role="alert" className="text-destructive text-sm">
              {actionError}
            </p>
          ) : null}
        </div>
      </div>

      <div className="bg-background/95 shrink-0 px-4 pb-4 pt-2 sm:px-8">
        <ChatComposer
          composer={composer}
          repositoryLocked
          repositoryName={project.data?.name ?? (task.data.projectId ? 'Repository' : null)}
        />
      </div>
    </div>
  );
}
