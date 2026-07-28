import { UnrecoverableError, type Job } from 'bullmq';
import type { AutomationSchedulerJob } from './queues.js';
import type { AutomationRecord, WorkerStore } from './store.js';

export function createAutomationScheduler(store: WorkerStore) {
  return async (
    job: Job<AutomationSchedulerJob>,
  ): Promise<{ scheduled: number; skipped: number }> => {
    const automations = await store.loadDueAutomations();
    let scheduled = 0;
    let skipped = 0;
    for (const automation of automations) {
      const fireTime = automation.nextRunAt;
      const expression = cronExpression(automation);
      const nextRunAt = nextCronOccurrence(expression, fireTime);
      const hasActiveRun = await store.automationHasActiveRun(automation.id);
      if (hasActiveRun && automation.concurrency === 'skip_if_running') {
        await store.recordAutomationFire(automation, fireTime, nextRunAt, 'skipped');
        skipped += 1;
        continue;
      }
      if (hasActiveRun && automation.concurrency === 'replace_existing') {
        await store.cancelActiveAutomationRuns(automation.id);
      }
      await store.recordAutomationFire(automation, fireTime, nextRunAt, 'queued');
      scheduled += 1;
      await job.updateProgress({
        heartbeatAt: new Date().toISOString(),
        automationId: automation.id,
        fireTime: fireTime.toISOString(),
      });
    }
    return { scheduled, skipped };
  };
}

export function nextCronOccurrence(expression: string, after: Date): Date {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) throw new UnrecoverableError(`Invalid cron expression: ${expression}`);
  const [minuteField, hourField, dayField, monthField, weekdayField] = fields;
  const minutes = parseField(minuteField ?? '', 0, 59);
  const hours = parseField(hourField ?? '', 0, 23);
  const days = parseField(dayField ?? '', 1, 31);
  const months = parseField(monthField ?? '', 1, 12);
  const weekdays = parseField(weekdayField ?? '', 0, 7, true);

  const candidate = new Date(after.getTime());
  candidate.setUTCSeconds(0, 0);
  candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);
  const limit = 2 * 366 * 24 * 60;
  for (let index = 0; index < limit; index += 1) {
    const weekday = candidate.getUTCDay();
    if (
      minutes.has(candidate.getUTCMinutes()) &&
      hours.has(candidate.getUTCHours()) &&
      days.has(candidate.getUTCDate()) &&
      months.has(candidate.getUTCMonth() + 1) &&
      (weekdays.has(weekday) || (weekday === 0 && weekdays.has(7)))
    ) {
      return candidate;
    }
    candidate.setUTCMinutes(candidate.getUTCMinutes() + 1);
  }
  throw new UnrecoverableError(`Cron expression has no occurrence within two years: ${expression}`);
}

function cronExpression(automation: AutomationRecord): string {
  if (
    typeof automation.triggerConfig === 'object' &&
    automation.triggerConfig !== null &&
    !Array.isArray(automation.triggerConfig)
  ) {
    const config = automation.triggerConfig as Record<string, unknown>;
    const expression = config.cron ?? config.expression;
    if (typeof expression === 'string') return expression;
  }
  throw new UnrecoverableError(`Automation ${automation.id} has no cron expression`);
}

function parseField(value: string, minimum: number, maximum: number, weekday = false): Set<number> {
  const values = new Set<number>();
  for (const part of value.split(',')) {
    const [rangePart, stepPart] = part.split('/');
    const step = stepPart === undefined ? 1 : Number(stepPart);
    if (!Number.isSafeInteger(step) || step <= 0) throw invalidField(value);
    let start: number;
    let end: number;
    if (rangePart === '*') {
      start = minimum;
      end = maximum;
    } else if (rangePart?.includes('-')) {
      const range = rangePart.split('-').map(Number);
      start = range[0] ?? Number.NaN;
      end = range[1] ?? Number.NaN;
    } else {
      start = Number(rangePart);
      end = start;
    }
    const allowedMaximum = weekday ? 7 : maximum;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < minimum ||
      end > allowedMaximum ||
      start > end
    ) {
      throw invalidField(value);
    }
    for (let current = start; current <= end; current += step) values.add(current);
  }
  return values;
}

function invalidField(value: string): UnrecoverableError {
  return new UnrecoverableError(`Invalid cron field: ${value}`);
}
