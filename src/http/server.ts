import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import { pool } from '../db/pool.ts';
import { currentUser } from './session.ts';
import { page } from './views/layout.ts';
import { messagePage } from './views/pages.ts';
import { registerOrganizerRoutes } from './routes/organizer.ts';
import { registerPartnerRoutes } from './routes/partner.ts';
import { registerWebRoutes } from './routes/web.ts';

const PARTNER_PREFIX = '/api/partner';

export async function buildServer(): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
    // IDs de evento/ticket nunca têm barra; rotas sem match caem no 404 handler.
    ignoreTrailingSlash: true,
    bodyLimit: 1_000_000,
  });

  await app.register(cookie);
  await app.register(formbody);

  /**
   * Parser tolerante: corpo que não é JSON válido chega ao handler como
   * `undefined`, e o handler responde 422 invalid_request — o contrato da API de
   * parceiros, em vez do 400 FST_ERR_CTP_INVALID_JSON do framework.
   *
   * O parser embutido de `application/json` é removido de propósito: ele é que
   * transformava `{"buyerEmail":` em 400. O catch-all `*` cobre content-types
   * não registrados (incluindo requisição sem `Content-Type`).
   */
  const tolerantJson = (
    _request: unknown,
    payload: unknown,
    done: (error: Error | null, body?: unknown) => void,
  ) => {
    const text = typeof payload === 'string' ? payload.trim() : '';
    if (text === '') return done(null, undefined);
    try {
      done(null, JSON.parse(text));
    } catch {
      done(null, undefined);
    }
  };

  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, tolerantJson);
  app.addContentTypeParser('*', { parseAs: 'string' }, tolerantJson);

  app.get('/health', async () => {
    await pool.query('SELECT 1');
    return { status: 'ok', service: 'catraca-api' };
  });

  app.setNotFoundHandler(async (request, reply) => {
    if (request.url.startsWith('/api/')) {
      return reply.code(404).send({ error: 'not_found' });
    }
    const user = await currentUser(request).catch(() => null);
    return reply
      .code(404)
      .header('content-type', 'text/html; charset=utf-8')
      .send(
        page({
          title: 'Página não encontrada',
          user,
          body: messagePage({ title: 'Página não encontrada', message: 'Esse endereço não existe.' }),
        }),
      );
  });

  app.setErrorHandler(async (rawError: unknown, request, reply) => {
    const error = rawError as { statusCode?: number; message?: string };
    const status = typeof error.statusCode === 'number' ? error.statusCode : 500;
    if (status >= 500) request.log.error({ err: error }, 'erro nao tratado');

    if (request.url.startsWith(PARTNER_PREFIX)) {
      // Erro de framework (JSON malformado, content-type recusado) em uma compra
      // é, pelo contrato, corpo inválido.
      if (status < 500) {
        return reply.code(request.method === 'POST' ? 422 : status).send({
          error: request.method === 'POST' ? 'invalid_request' : 'bad_request',
        });
      }
      return reply.code(500).send({ error: 'internal_error' });
    }
    if (request.url.startsWith('/api/')) {
      return reply.code(status >= 500 ? 500 : status).send({ error: 'internal_error' });
    }

    return reply
      .code(status >= 500 ? 500 : status)
      .header('content-type', 'text/html; charset=utf-8')
      .send(
        page({
          title: 'Erro',
          user: null,
          body: messagePage({
            title: 'Algo deu errado',
            message: status >= 500 ? 'Erro interno. Tente novamente.' : error.message ?? 'Requisição inválida.',
          }),
        }),
      );
  });

  /**
   * As rotas são registradas DEPOIS dos handlers de erro e 404: em Fastify cada
   * plugin encapsula o seu contexto e herda o handler vigente no momento do
   * registro. Registrar antes deixava a API de parceiros com o handler padrão.
   */
  await app.register(registerPartnerRoutes, { prefix: PARTNER_PREFIX });
  await app.register(registerWebRoutes);
  await app.register(registerOrganizerRoutes);

  return app;
}
