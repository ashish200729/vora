import { z } from 'zod';

export const runEventTypeSchema = z.enum([
  'run.created',
  'run.queued',
  'run.status_changed',
  'agent.message_started',
  'agent.message_updated',
  'agent.message_completed',
  'tool.started',
  'tool.output',
  'tool.completed',
  'tool.failed',
  'file.changed',
  'test.started',
  'test.completed',
  'verification.completed',
  'artifact.created',
  'approval.requested',
  'approval.resolved',
  'run.completed',
  'run.failed',
  'run.cancelled',
  'steering.received',
  'index.progress',
]);

export type RunEventType = z.infer<typeof runEventTypeSchema>;

const baseEventFields = {
  runId: z.string().uuid(),
  taskId: z.string().uuid().optional(),
  projectId: z.string().uuid().nullable().optional(),
  timestamp: z.string().datetime(),
};

export const runCreatedEventSchema = z.object({
  type: z.literal('run.created'),
  ...baseEventFields,
  payload: z.object({
    mode: z.string(),
    model: z.string().optional(),
  }),
});

export const runQueuedEventSchema = z.object({
  type: z.literal('run.queued'),
  ...baseEventFields,
  payload: z.object({
    queue: z.string(),
    jobId: z.string(),
  }),
});

export const runStatusChangedEventSchema = z.object({
  type: z.literal('run.status_changed'),
  ...baseEventFields,
  payload: z.object({
    from: z.string(),
    to: z.string(),
    reason: z.string().optional(),
  }),
});

export const agentMessageStartedEventSchema = z.object({
  type: z.literal('agent.message_started'),
  ...baseEventFields,
  payload: z.object({
    messageId: z.string().uuid(),
    role: z.string(),
  }),
});

export const agentMessageUpdatedEventSchema = z.object({
  type: z.literal('agent.message_updated'),
  ...baseEventFields,
  payload: z.object({
    messageId: z.string().uuid(),
    contentDelta: z.string(),
  }),
});

export const agentMessageCompletedEventSchema = z.object({
  type: z.literal('agent.message_completed'),
  ...baseEventFields,
  payload: z.object({
    messageId: z.string().uuid(),
    content: z.string(),
    role: z.string(),
  }),
});

export const toolStartedEventSchema = z.object({
  type: z.literal('tool.started'),
  ...baseEventFields,
  payload: z.object({
    toolCallId: z.string(),
    toolName: z.string(),
    inputSummary: z.record(z.unknown()).optional(),
  }),
});

export const toolOutputEventSchema = z.object({
  type: z.literal('tool.output'),
  ...baseEventFields,
  payload: z.object({
    toolCallId: z.string(),
    chunk: z.string(),
    stream: z.enum(['stdout', 'stderr']).optional(),
  }),
});

export const toolCompletedEventSchema = z.object({
  type: z.literal('tool.completed'),
  ...baseEventFields,
  payload: z.object({
    toolCallId: z.string(),
    toolName: z.string(),
    durationMs: z.number(),
    outputSummary: z.string().optional(),
  }),
});

export const toolFailedEventSchema = z.object({
  type: z.literal('tool.failed'),
  ...baseEventFields,
  payload: z.object({
    toolCallId: z.string(),
    toolName: z.string(),
    errorCode: z.string(),
    message: z.string(),
  }),
});

export const fileChangedEventSchema = z.object({
  type: z.literal('file.changed'),
  ...baseEventFields,
  payload: z.object({
    path: z.string(),
    changeType: z.enum(['created', 'modified', 'deleted', 'renamed']),
  }),
});

export const testStartedEventSchema = z.object({
  type: z.literal('test.started'),
  ...baseEventFields,
  payload: z.object({
    command: z.string(),
    phase: z.enum(['baseline', 'verification', 'targeted']),
  }),
});

export const testCompletedEventSchema = z.object({
  type: z.literal('test.completed'),
  ...baseEventFields,
  payload: z.object({
    command: z.string(),
    passed: z.boolean(),
    exitCode: z.number().nullable(),
    summary: z.string().optional(),
  }),
});

export const verificationCompletedEventSchema = z.object({
  type: z.literal('verification.completed'),
  ...baseEventFields,
  payload: z.object({
    outcome: z.string(),
    risk: z.string(),
    explanation: z.string(),
  }),
});

export const artifactCreatedEventSchema = z.object({
  type: z.literal('artifact.created'),
  ...baseEventFields,
  payload: z.object({
    artifactId: z.string().uuid(),
    artifactType: z.string(),
    name: z.string(),
    sizeBytes: z.number().optional(),
  }),
});

export const approvalRequestedEventSchema = z.object({
  type: z.literal('approval.requested'),
  ...baseEventFields,
  payload: z.object({
    action: z.string(),
    risk: z.string(),
    reason: z.string(),
    diffHash: z.string().optional(),
  }),
});

export const approvalResolvedEventSchema = z.object({
  type: z.literal('approval.resolved'),
  ...baseEventFields,
  payload: z.object({
    action: z.string(),
    approved: z.boolean(),
    reason: z.string().optional(),
  }),
});

export const runCompletedEventSchema = z.object({
  type: z.literal('run.completed'),
  ...baseEventFields,
  payload: z.object({
    summary: z.string().optional(),
    pullRequestUrl: z.string().url().optional(),
    patchArtifactId: z.string().uuid().optional(),
  }),
});

export const runFailedEventSchema = z.object({
  type: z.literal('run.failed'),
  ...baseEventFields,
  payload: z.object({
    errorCode: z.string(),
    message: z.string(),
    recoverability: z.enum(['retryable', 'needs_input', 'fatal']).optional(),
  }),
});

export const runCancelledEventSchema = z.object({
  type: z.literal('run.cancelled'),
  ...baseEventFields,
  payload: z.object({
    reason: z.string().optional(),
  }),
});

export const steeringReceivedEventSchema = z.object({
  type: z.literal('steering.received'),
  ...baseEventFields,
  payload: z.object({
    messageId: z.string().uuid(),
  }),
});

export const indexProgressEventSchema = z.object({
  type: z.literal('index.progress'),
  ...baseEventFields,
  payload: z.object({
    projectId: z.string().uuid(),
    phase: z.string(),
    progress: z.number().min(0).max(1),
    message: z.string().optional(),
  }),
});

export const runEventSchema = z.discriminatedUnion('type', [
  runCreatedEventSchema,
  runQueuedEventSchema,
  runStatusChangedEventSchema,
  agentMessageStartedEventSchema,
  agentMessageUpdatedEventSchema,
  agentMessageCompletedEventSchema,
  toolStartedEventSchema,
  toolOutputEventSchema,
  toolCompletedEventSchema,
  toolFailedEventSchema,
  fileChangedEventSchema,
  testStartedEventSchema,
  testCompletedEventSchema,
  verificationCompletedEventSchema,
  artifactCreatedEventSchema,
  approvalRequestedEventSchema,
  approvalResolvedEventSchema,
  runCompletedEventSchema,
  runFailedEventSchema,
  runCancelledEventSchema,
  steeringReceivedEventSchema,
  indexProgressEventSchema,
]);

export type RunEvent = z.infer<typeof runEventSchema>;

export interface PersistedRunEvent {
  id: number;
  runId: string;
  type: RunEventType;
  payload: Record<string, unknown>;
  createdAt: string;
}

export function createEventId(): string {
  return crypto.randomUUID();
}

export function parseRunEvent(input: unknown): RunEvent {
  return runEventSchema.parse(input);
}
