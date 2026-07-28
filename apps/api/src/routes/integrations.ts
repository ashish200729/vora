import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';
import { parseBody, parseQuery } from '../lib/validation.js';

const OAUTH_STATE_COOKIE = 'vora_github_oauth_state';

function readCookie(header: string | undefined, name: string): string | undefined {
  return header
    ?.split(';')
    .map((part) => part.trim().split('='))
    .find(([key]) => key === name)
    ?.slice(1)
    .join('=');
}

function stateCookie(value: string, secure: boolean, maxAge: number): string {
  return [
    `${OAUTH_STATE_COOKIE}=${value}`,
    'Path=/api/v1/integrations/github/oauth/callback',
    'HttpOnly',
    'SameSite=Lax',
    secure ? 'Secure' : null,
    `Max-Age=${maxAge}`,
  ]
    .filter(Boolean)
    .join('; ');
}

export async function integrationRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/integrations/github',
    { schema: { tags: ['integrations'], summary: 'Get GitHub connection status' } },
    async (_request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return app.services.github.status();
    },
  );

  app.get(
    '/api/v1/integrations/github/oauth/start',
    { schema: { tags: ['integrations'], summary: 'Start GitHub OAuth authorization' } },
    async (_request, reply) => {
      const authorization = app.services.github.authorizationRequest();
      reply.header('Cache-Control', 'no-store');
      reply.header(
        'Set-Cookie',
        stateCookie(authorization.state, app.env.NODE_ENV === 'production', 10 * 60),
      );
      return reply.redirect(authorization.url, 302);
    },
  );

  app.get(
    '/api/v1/integrations/github/oauth/callback',
    {
      schema: { tags: ['integrations'], summary: 'Complete GitHub OAuth authorization' },
    },
    async (request, reply) => {
      const parsedQuery = z
        .object({
          code: z.string().trim().min(1).max(512).optional(),
          state: z.string().trim().min(1).max(2048).optional(),
          error: z.string().trim().max(120).optional(),
        })
        .safeParse(request.query);
      reply.header('Cache-Control', 'no-store');
      reply.header('Set-Cookie', stateCookie('', app.env.NODE_ENV === 'production', 0));
      if (!parsedQuery.success) {
        return reply.redirect(app.services.github.resultUrl('error'), 302);
      }
      const query = parsedQuery.data;

      const cookieState = readCookie(request.headers.cookie, OAUTH_STATE_COOKIE);
      if (!query.state || !cookieState || query.state !== cookieState) {
        return reply.redirect(app.services.github.resultUrl('error'), 302);
      }

      try {
        app.services.github.validateAuthorizationState(query.state);
        if (query.error) {
          return reply.redirect(app.services.github.resultUrl('cancelled'), 302);
        }
        if (!query.code) {
          return reply.redirect(app.services.github.resultUrl('error'), 302);
        }
        await app.services.github.completeAuthorization(query.code, query.state);
        return reply.redirect(app.services.github.resultUrl('connected'), 302);
      } catch (error) {
        const result =
          error instanceof ApiError && error.code === 'GITHUB_SCOPE_INSUFFICIENT'
            ? 'permissions'
            : 'error';
        return reply.redirect(app.services.github.resultUrl(result), 302);
      }
    },
  );

  app.delete(
    '/api/v1/integrations/github',
    { schema: { tags: ['integrations'], summary: 'Disconnect the GitHub account' } },
    async (_request, reply) => {
      await app.services.github.disconnect();
      return reply.status(204).send();
    },
  );

  app.get(
    '/api/v1/integrations/github/repositories',
    { schema: { tags: ['integrations'], summary: 'List accessible GitHub repositories' } },
    async (request) => {
      const { query } = parseQuery(
        request,
        z.object({ query: z.string().trim().max(120).optional() }),
      );
      return app.services.github.repositories(query);
    },
  );

  app.post(
    '/api/v1/integrations/github/repositories/import',
    { schema: { tags: ['integrations'], summary: 'Import a connected GitHub repository' } },
    async (request, reply) => {
      const { fullName } = parseBody(
        request,
        z.object({
          fullName: z
            .string()
            .trim()
            .regex(/^[^/\s]+\/[^/\s]+$/)
            .max(255),
        }),
      );
      const result = await app.services.github.importRepository(fullName);
      const project = await app.services.projects.get(result.project.id);
      const source = project.sources[0];
      const index =
        result.imported && source
          ? await app.services.indexing.enqueue(project.id, source.id)
          : null;
      return reply.status(result.imported ? 201 : 200).send({
        project,
        imported: result.imported,
        index,
      });
    },
  );
}
