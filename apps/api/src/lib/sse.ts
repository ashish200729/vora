import type { FastifyReply, FastifyRequest } from 'fastify';

export interface SseEvent {
  id: string | number;
  event: string;
  data: unknown;
}

export function writeSseEvent(reply: FastifyReply, event: SseEvent): void {
  reply.raw.write(`id: ${event.id}\n`);
  reply.raw.write(`event: ${event.event}\n`);
  reply.raw.write(`data: ${JSON.stringify(event.data)}\n\n`);
}

export function openSse(request: FastifyRequest, reply: FastifyReply): () => void {
  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  reply.raw.flushHeaders();

  const heartbeat = setInterval(() => {
    if (!reply.raw.destroyed) reply.raw.write(`: heartbeat ${Date.now()}\n\n`);
  }, 15_000);
  const close = () => clearInterval(heartbeat);
  request.raw.once('close', close);
  reply.raw.once('close', close);
  return close;
}

export function lastEventSequence(request: FastifyRequest): number {
  const raw = request.headers['last-event-id'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value) return 0;
  const parsed = Number.parseInt(value, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
}
