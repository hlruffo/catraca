import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isValidCardNumber, normalizeCardNumber } from '../../domain/cards.ts';
import { getEventOnSale, listEventsOnSale } from '../../services/events.ts';
import { listParticipantTickets, purchaseTicket } from '../../services/purchases.ts';
import { authenticate, signUpParticipant } from '../../services/users.ts';
import { clearSession, currentUser, setSession } from '../session.ts';
import { page, type Flash } from '../views/layout.ts';
import {
  eventDetailPage,
  loginPage,
  messagePage,
  myTicketsPage,
  showcasePage,
  signupPage,
  SOLD_OUT_TEXT,
} from '../views/pages.ts';

const FLASHES: Record<string, Flash> = {
  purchased: { kind: 'ok', message: 'Compra registrada. O ingresso nasce pendente e fica confirmado quando o gateway aprovar.' },
  sold_out: { kind: 'err', message: SOLD_OUT_TEXT },
  invalid_card: { kind: 'err', message: 'Número do cartão inválido: informe exatamente 16 dígitos.' },
  event_not_available: { kind: 'err', message: 'Este evento não está à venda.' },
  logged_out: { kind: 'info', message: 'Sessão encerrada.' },
  signed_up: { kind: 'ok', message: 'Conta criada. Bem-vindo!' },
};

function flashFrom(request: FastifyRequest): Flash | null {
  const raw = (request.query as { flash?: unknown } | undefined)?.flash;
  return typeof raw === 'string' ? FLASHES[raw] ?? null : null;
}

/** Evita open redirect: só caminhos internos são aceitos em `next`. */
function safeNext(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) return fallback;
  return raw;
}

export async function registerWebRoutes(app: FastifyInstance): Promise<void> {
  const send = (reply: FastifyReply, body: string) =>
    reply.header('content-type', 'text/html; charset=utf-8').send(body);

  // R02: vitrine — apenas eventos publicados e não cancelados.
  app.get('/', async (request, reply) => {
    const [user, events] = await Promise.all([currentUser(request), listEventsOnSale()]);
    return send(
      reply,
      page({
        title: 'Eventos',
        user,
        flash: flashFrom(request),
        body: showcasePage({ events, user }),
      }),
    );
  });

  app.get<{ Params: { id: string } }>('/events/:id', async (request, reply) => {
    const user = await currentUser(request);
    const event = await getEventOnSale(request.params.id);
    if (!event) {
      return send(
        reply.code(404),
        page({
          title: 'Evento não encontrado',
          user,
          body: messagePage({
            title: 'Evento não encontrado',
            message: 'Este evento não existe ou não está à venda.',
          }),
        }),
      );
    }
    return send(
      reply,
      page({
        title: event.name,
        user,
        flash: flashFrom(request),
        body: eventDetailPage({ event, user }),
      }),
    );
  });

  // ---------------------------------------------------------------- cadastro
  app.get('/signup', async (request, reply) => {
    const user = await currentUser(request);
    if (user) return reply.redirect('/');
    const next = safeNext((request.query as { next?: unknown }).next, '');
    return send(
      reply,
      page({
        title: 'Criar conta',
        user: null,
        body: signupPage({ next: next || undefined }),
      }),
    );
  });

  app.post<{ Body: Record<string, string | undefined> }>('/signup', async (request, reply) => {
    const body = request.body ?? {};
    const result = await signUpParticipant({
      name: body.name ?? '',
      email: body.email ?? '',
      password: body.password ?? '',
    });
    if (!result.ok) {
      return send(
        reply.code(422),
        page({
          title: 'Criar conta',
          user: null,
          body: signupPage({
            errors: result.errors as Record<string, string>,
            values: { name: body.name ?? '', email: body.email ?? '' },
            next: safeNext(body.next, '') || undefined,
          }),
        }),
      );
    }
    setSession(reply, result.user.id);
    const next = safeNext(body.next, '/my-tickets');
    return reply.redirect(`${next}${next.includes('?') ? '&' : '?'}flash=signed_up`);
  });

  // ------------------------------------------------------------------- login
  app.get('/login', async (request, reply) => {
    const user = await currentUser(request);
    if (user) return reply.redirect(user.role === 'organizer' ? '/organizer' : '/my-tickets');
    const next = safeNext((request.query as { next?: unknown }).next, '');
    return send(
      reply,
      page({
        title: 'Entrar',
        user: null,
        flash: flashFrom(request),
        body: loginPage({ next: next || undefined }),
      }),
    );
  });

  app.post<{ Body: Record<string, string | undefined> }>('/login', async (request, reply) => {
    const body = request.body ?? {};
    const user = await authenticate(body.email ?? '', body.password ?? '');
    if (!user) {
      return send(
        reply.code(401),
        page({
          title: 'Entrar',
          user: null,
          body: loginPage({
            error: 'E-mail ou senha inválidos.',
            email: body.email ?? '',
            next: safeNext(body.next, '') || undefined,
          }),
        }),
      );
    }
    setSession(reply, user.id);
    const fallback = user.role === 'organizer' ? '/organizer' : '/my-tickets';
    return reply.redirect(safeNext(body.next, fallback));
  });

  app.post('/logout', async (_request, reply) => {
    clearSession(reply);
    return reply.redirect('/?flash=logged_out');
  });

  // ------------------------------------------------------- meus ingressos (R09)
  app.get('/my-tickets', async (request, reply) => {
    const user = await currentUser(request);
    if (!user) return reply.redirect('/login?next=/my-tickets');
    if (user.role !== 'participant') return reply.redirect('/organizer');
    const tickets = await listParticipantTickets(user.id);
    return send(
      reply,
      page({
        title: 'Meus ingressos',
        user,
        flash: flashFrom(request),
        body: myTicketsPage({ tickets }),
      }),
    );
  });

  // ------------------------------------------- compra pela vitrine (R06/R07)
  app.post<{ Params: { id: string }; Body: Record<string, string | undefined> }>(
    '/events/:id/purchases',
    async (request, reply) => {
      const user = await currentUser(request);
      if (!user) return reply.redirect(`/login?next=/events/${request.params.id}`);
      if (user.role !== 'participant') {
        return reply.redirect(`/events/${request.params.id}?flash=event_not_available`);
      }

      const card = normalizeCardNumber(request.body?.cardNumber ?? '');
      // Cartão fora de 16 dígitos: rejeitado antes de criar o ingresso.
      if (!isValidCardNumber(card)) {
        return reply.redirect(`/events/${request.params.id}?flash=invalid_card`);
      }

      const result = await purchaseTicket({
        eventId: request.params.id,
        buyerEmail: user.email,
        cardNumber: card,
        channel: 'storefront',
        participantId: user.id,
      });

      if (!result.ok) {
        return reply.redirect(`/events/${request.params.id}?flash=${result.reason}`);
      }
      return reply.redirect('/my-tickets?flash=purchased');
    },
  );
}
