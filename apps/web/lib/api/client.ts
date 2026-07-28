import type { ApiErrorPayload } from './types';

const API_BASE_URL = process.env.NEXT_PUBLIC_VORA_API_URL?.replace(/\/+$/, '') ?? '';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function createIdempotencyKey(scope = 'request'): string {
  const id =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${scope}:${id}`;
}

function isApiErrorPayload(value: unknown): value is ApiErrorPayload {
  if (!value || typeof value !== 'object' || !('error' in value)) return false;
  const error = (value as { error?: unknown }).error;
  return (
    !!error &&
    typeof error === 'object' &&
    typeof (error as { code?: unknown }).code === 'string' &&
    typeof (error as { message?: unknown }).message === 'string'
  );
}

async function parseError(response: Response): Promise<ApiError> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }

  if (isApiErrorPayload(body)) {
    return new ApiError(response.status, body.error.code, body.error.message, body.error.details);
  }

  // Next.js rewrites surface a bare 500 when the API process is down.
  if (response.status >= 500) {
    return new ApiError(
      response.status,
      'API_UNAVAILABLE',
      'Vora API is unavailable. Start the backend with `pnpm dev` (Postgres + Redis + API).',
      body,
    );
  }

  return new ApiError(
    response.status,
    response.status === 0 ? 'API_UNREACHABLE' : 'HTTP_ERROR',
    response.statusText || `Request failed with status ${response.status}`,
  );
}

export interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  idempotencyKey?: string;
}

export async function apiRequest<T>(
  path: string,
  { body, idempotencyKey, headers, ...init }: ApiRequestOptions = {},
): Promise<T> {
  const requestHeaders = new Headers(headers);
  if (body !== undefined && !(body instanceof FormData)) {
    requestHeaders.set('Content-Type', 'application/json');
  }
  if (idempotencyKey) requestHeaders.set('Idempotency-Key', idempotencyKey);

  let response: Response;
  try {
    const requestPath = path.startsWith('/') ? path : `/api/v1/${path}`;
    response = await fetch(`${API_BASE_URL}${requestPath}`, {
      ...init,
      headers: requestHeaders,
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
  } catch (error) {
    throw new ApiError(
      0,
      'API_UNREACHABLE',
      'Vora API is unavailable. Check that the backend is running.',
      error instanceof Error ? { cause: error.message } : undefined,
    );
  }

  if (!response.ok) throw await parseError(response);
  if (response.status === 204) return undefined as T;

  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export const api = {
  get: <T>(path: string, options?: Omit<ApiRequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'GET' }),
  post: <T>(path: string, body?: unknown, options?: Omit<ApiRequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'POST', body }),
  put: <T>(path: string, body?: unknown, options?: Omit<ApiRequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown, options?: Omit<ApiRequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'PATCH', body }),
  delete: <T = void>(path: string, options?: Omit<ApiRequestOptions, 'method' | 'body'>) =>
    apiRequest<T>(path, { ...options, method: 'DELETE' }),
};
