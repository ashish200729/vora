import type { RunEvent } from './types';

const RUN_EVENT_TYPES = [
  'run.created',
  'run.state_changed',
  'run.status_changed',
  'run.cancel.requested',
  'run.cancelled',
  'run.publish.requested',
  'approval.requested',
  'approval.resolved',
  'message.created',
  'agent.message_started',
  'agent.message_updated',
  'agent.message_completed',
  'steering.received',
  'test.started',
  'tool.started',
  'tool.completed',
  'tool.failed',
  'file.changed',
  'test.completed',
  'artifact.created',
  'verification.completed',
  'run.completed',
  'run.failed',
] as const;

export interface RunEventSubscription {
  close: () => void;
  getLastEventId: () => string | null;
}

export function subscribeToRunEvents(
  runId: string,
  handlers: {
    onEvent: (event: RunEvent, lastEventId: string) => void;
    onError?: (event: Event) => void;
    eventTypes?: readonly string[];
  },
): RunEventSubscription {
  const source = new EventSource(`/api/v1/runs/${runId}/events`);
  let lastEventId: string | null = null;

  const listener = (event: Event) => {
    const message = event as MessageEvent<string>;
    lastEventId = message.lastEventId || lastEventId;
    try {
      const data = JSON.parse(message.data) as Partial<RunEvent>;
      handlers.onEvent(
        {
          type: data.type ?? message.type,
          runId,
          taskId: data.taskId ?? '',
          projectId: data.projectId ?? '',
          timestamp: data.timestamp ?? new Date().toISOString(),
          payload: data.payload ?? (data as Record<string, unknown>),
        },
        message.lastEventId,
      );
    } catch {
      // Ignore malformed event data and keep the stream alive.
    }
  };

  for (const eventType of handlers.eventTypes ?? RUN_EVENT_TYPES) {
    source.addEventListener(eventType, listener);
  }
  if (handlers.onError) source.addEventListener('error', handlers.onError);

  // Native EventSource automatically reconnects and sends Last-Event-ID using
  // the latest `id:` field received from the server.
  return {
    close: () => source.close(),
    getLastEventId: () => lastEventId,
  };
}
