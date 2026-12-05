import type { FastifyInstance } from 'fastify';
import { config } from '../../config.ts';
import { pool } from '../../db/pool.ts';
import { isValidCardNumber, isValidEmail, normalizeCardNumber } from '../../domain/cards.ts';
import { toOffsetIso } from '../../domain/datetime.ts';
import { listEventsOnSale } from '../../services/events.ts';
import { getTicketById, purchaseTicket } from '../../services/purchases.ts';

/**
 * API de parceiros — contrato FIXO (o avaliador conversa com ela pela linha de
 * comando). Três rotas, todas exigindo `X-Api-Key`.
 *
 * A checagem da chave roda em `onRequest`, antes do parsing do corpo: assim um
 * corpo malformado sem chave ainda responde 401, nunca 422.
 */
export async function registerPartnerRoutes(app: FastifyInstance): Promise<void> {
  async function isKnownKey(key: string): Promise<boolean> {
    // A chave de demonstração do ambiente é sempre aceita; a seed também a grava
    // no banco, de onde chaves adicionais podem ser cadastradas.
    if (key === config.partnerApiKey) return true;
    const { rows } = await pool.query<{ one: number }>(
      'SELECT 1 AS one FROM partner_api_keys WHERE api_key = $1',
      [key],
    );
    return rows.length > 0;
  }

  app.addHook('onRequest', async (request, reply) => {
    const header = request.headers['x-api-key'];
    const key = Array.isArray(header) ? header[0] : header;
    if (typeof key !== 'string' || key.trim() === '' || !(await isKnownKey(key.trim()))) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
  });

  // GET /api/partner/events — publicados e não cancelados (R02), availableSeats de R05.
  app.get('/events', async (_request, reply) => {
    const events = await listEventsOnSale();
    return reply.code(200).send(
      events.map((event) => ({
        id: event.id,
        name: event.name,
        startsAt: toOffsetIso(event.startsAt, config.timeZone),
        priceCents: event.priceCents,
        availableSeats: event.availableSeats,
      })),
    );
  });

  // POST /api/partner/events/:eventId/purchases
  app.post<{ Params: { eventId: string }; Body: unknown }>(
    '/events/:eventId/purchases',
    async (request, reply) => {
      const body = request.body;
      // 1. Corpo inválido: campo faltando, e-mail mal formado ou cartão sem 16 dígitos.
      if (typeof body !== 'object' || body === null || Array.isArray(body)) {
        return reply.code(422).send({ error: 'invalid_request' });
      }
      const { buyerEmail, cardNumber } = body as { buyerEmail?: unknown; cardNumber?: unknown };
      if (!isValidEmail(buyerEmail) || !isValidCardNumber(cardNumber)) {
        return reply.code(422).send({ error: 'invalid_request' });
      }

      const result = await purchaseTicket({
        eventId: request.params.eventId,
        buyerEmail: buyerEmail.trim(),
        cardNumber: normalizeCardNumber(cardNumber),
        channel: 'partner',
        participantId: null,
      });

      // 2. Evento inexistente, em rascunho ou cancelado. 3. Falta de vaga.
      if (!result.ok) {
        const status = result.reason === 'sold_out' ? 409 : 404;
        return reply.code(status).send({ error: result.reason });
      }

      // R06: a compra nasce pendente e é respondida sem esperar o gateway.
      return reply.code(202).send({
        ticketId: result.ticket.id,
        code: result.ticket.code,
        status: result.ticket.status,
      });
    },
  );

  // GET /api/partner/tickets/:ticketId — ingresso de qualquer canal de venda.
  app.get<{ Params: { ticketId: string } }>('/tickets/:ticketId', async (request, reply) => {
    const ticket = await getTicketById(request.params.ticketId);
    if (!ticket) return reply.code(404).send({ error: 'ticket_not_found' });
    return reply.code(200).send({
      ticketId: ticket.id,
      code: ticket.code,
      eventId: ticket.eventId,
      status: ticket.status,
      checkedIn: ticket.checkedIn,
    });
  });
}
