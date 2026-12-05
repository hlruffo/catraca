import type { FastifyInstance, FastifyReply } from 'fastify';
import { fromLocalInput } from '../../domain/datetime.ts';
import type { EventInputErrors } from '../../domain/events.ts';
import { parsePriceToCents } from '../../domain/money.ts';
import { checkInTicket } from '../../services/checkin.ts';
import { getDashboard } from '../../services/dashboard.ts';
import {
  cancelEvent,
  createEvent,
  getOwnedEvent,
  listOrganizerEvents,
  publishEvent,
  updateEvent,
  type EventWithSeats,
} from '../../services/events.ts';
import { listEventTickets } from '../../services/purchases.ts';
import { config } from '../../config.ts';
import type { User } from '../../services/users.ts';
import { currentUser } from '../session.ts';
import { page, type Flash } from '../views/layout.ts';
import { manageEventPage, messagePage, newEventPage, organizerEventsPage } from '../views/pages.ts';

const FLASHES: Record<string, Flash> = {
  created: { kind: 'ok', message: 'Evento criado como rascunho.' },
  published: { kind: 'ok', message: 'Evento publicado: já aparece na vitrine e na API.' },
  saved: { kind: 'ok', message: 'Evento atualizado.' },
  cancelled: { kind: 'ok', message: 'Evento cancelado. Confirmados foram estornados e pendentes cancelados.' },
  cannot_publish: { kind: 'err', message: 'Não foi possível publicar este evento.' },
  cannot_cancel: { kind: 'err', message: 'Somente evento publicado pode ser cancelado.' },
  event_cancelled: { kind: 'err', message: 'Evento cancelado: a operação não é permitida.' },
};

type FormValues = {
  name?: string;
  startsAt?: string;
  venue?: string;
  capacity?: string;
  price?: string;
};

function parseEventForm(body: Record<string, string | undefined>) {
  const capacityRaw = (body.capacity ?? '').trim();
  return {
    values: {
      name: body.name ?? '',
      startsAt: body.startsAt ?? '',
      venue: body.venue ?? '',
      capacity: capacityRaw,
      price: body.price ?? '',
    } satisfies FormValues,
    input: {
      name: body.name ?? '',
      venue: body.venue ?? '',
      startsAt: fromLocalInput(body.startsAt ?? '', config.timeZone),
      capacity: /^\d+$/.test(capacityRaw) ? Number.parseInt(capacityRaw, 10) : null,
      priceCents: parsePriceToCents(body.price ?? ''),
    },
  };
}

export async function registerOrganizerRoutes(app: FastifyInstance): Promise<void> {
  const send = (reply: FastifyReply, body: string) =>
    reply.header('content-type', 'text/html; charset=utf-8').send(body);

  /**
   * R13: participante e visitante não acessam a área de organizador.
   * Visitante vai para o login; participante recebe 403 sem nenhum dado de evento.
   */
  async function requireOrganizer(
    request: Parameters<typeof currentUser>[0],
    reply: FastifyReply,
  ): Promise<User | null> {
    const user = await currentUser(request);
    if (!user) {
      await reply.redirect(`/login?next=${encodeURIComponent(request.url)}`);
      return null;
    }
    if (user.role !== 'organizer') {
      send(
        reply.code(403),
        page({
          title: 'Acesso restrito',
          user,
          body: messagePage({
            title: 'Acesso restrito',
            message: 'Esta área é exclusiva de organizadores.',
          }),
        }),
      );
      return null;
    }
    return user;
  }

  /**
   * R13: carrega o evento apenas se for do organizador autenticado. Quando não é,
   * responde 404 genérico — nem nome, nem números, nem ingressos aparecem.
   */
  async function loadOwned(
    eventId: string,
    user: User,
    reply: FastifyReply,
  ): Promise<EventWithSeats | null> {
    const event = await getOwnedEvent(eventId, user.id);
    if (!event) {
      send(
        reply.code(404),
        page({
          title: 'Evento não encontrado',
          user,
          body: messagePage({
            title: 'Evento não encontrado',
            message: 'Nenhum evento seu corresponde a esse endereço.',
          }),
        }),
      );
      return null;
    }
    return event;
  }

  async function renderManage(
    reply: FastifyReply,
    user: User,
    event: EventWithSeats,
    extra: {
      status?: number;
      flash?: Flash | null;
      errors?: EventInputErrors;
      values?: FormValues;
      checkinMessage?: string | null;
    } = {},
  ) {
    const [dashboard, tickets] = await Promise.all([
      getDashboard(event),
      listEventTickets(event.id),
    ]);
    return send(
      extra.status ? reply.code(extra.status) : reply,
      page({
        title: event.name,
        user,
        flash: extra.flash ?? null,
        body: manageEventPage({
          event,
          dashboard,
          tickets,
          errors: extra.errors,
          values: extra.values,
          checkinMessage: extra.checkinMessage ?? null,
        }),
      }),
    );
  }

  // R13: lista somente os eventos do próprio organizador.
  app.get('/organizer', async (request, reply) => {
    const user = await requireOrganizer(request, reply);
    if (!user) return reply;
    const events = await listOrganizerEvents(user.id);
    const raw = (request.query as { flash?: unknown }).flash;
    return send(
      reply,
      page({
        title: 'Meus eventos',
        user,
        flash: typeof raw === 'string' ? FLASHES[raw] ?? null : null,
        body: organizerEventsPage({ events, user }),
      }),
    );
  });

  app.get('/organizer/events/new', async (request, reply) => {
    const user = await requireOrganizer(request, reply);
    if (!user) return reply;
    return send(reply, page({ title: 'Criar evento', user, body: newEventPage({}) }));
  });

  // R01/R02: cria no passado é rejeitado; evento nasce rascunho.
  app.post<{ Body: Record<string, string | undefined> }>('/organizer/events', async (request, reply) => {
    const user = await requireOrganizer(request, reply);
    if (!user) return reply;
    const { values, input } = parseEventForm(request.body ?? {});
    const result = await createEvent(user.id, input);
    if (!result.ok) {
      return send(
        reply.code(422),
        page({
          title: 'Criar evento',
          user,
          body: newEventPage({ errors: result.errors, values }),
        }),
      );
    }
    return reply.redirect(`/organizer/events/${result.event.id}?flash=created`);
  });

  // R04: página de gestão com endereço próprio (painel, edição, check-in, operações).
  app.get<{ Params: { id: string } }>('/organizer/events/:id', async (request, reply) => {
    const user = await requireOrganizer(request, reply);
    if (!user) return reply;
    const event = await loadOwned(request.params.id, user, reply);
    if (!event) return reply;
    const raw = (request.query as { flash?: unknown }).flash;
    return renderManage(reply, user, event, {
      flash: typeof raw === 'string' ? FLASHES[raw] ?? null : null,
    });
  });

  // R01/R03/R11: edição valida data futura e lotação, e é bloqueada em evento cancelado.
  app.post<{ Params: { id: string }; Body: Record<string, string | undefined> }>(
    '/organizer/events/:id',
    async (request, reply) => {
      const user = await requireOrganizer(request, reply);
      if (!user) return reply;
      const { values, input } = parseEventForm(request.body ?? {});
      const result = await updateEvent(request.params.id, user.id, input);

      if (result.ok) return reply.redirect(`/organizer/events/${request.params.id}?flash=saved`);
      if (result.reason === 'not_found') {
        const missing = await loadOwned(request.params.id, user, reply);
        if (!missing) return reply;
        return reply;
      }
      if (result.reason === 'cancelled') {
        return reply.redirect(`/organizer/events/${request.params.id}?flash=event_cancelled`);
      }

      const event = await loadOwned(request.params.id, user, reply);
      if (!event) return reply;
      return renderManage(reply, user, event, { status: 422, errors: result.errors, values });
    },
  );

  // R02: publicação.
  app.post<{ Params: { id: string } }>('/organizer/events/:id/publish', async (request, reply) => {
    const user = await requireOrganizer(request, reply);
    if (!user) return reply;
    const result = await publishEvent(request.params.id, user.id);
    if (result.ok) return reply.redirect(`/organizer/events/${request.params.id}?flash=published`);
    if (result.reason === 'not_found') {
      const missing = await loadOwned(request.params.id, user, reply);
      if (!missing) return reply;
      return reply;
    }
    const flash = result.reason === 'cancelled' ? 'event_cancelled' : 'cannot_publish';
    return reply.redirect(`/organizer/events/${request.params.id}?flash=${flash}`);
  });

  // R11: cancelamento irreversível de evento publicado.
  app.post<{ Params: { id: string } }>('/organizer/events/:id/cancel', async (request, reply) => {
    const user = await requireOrganizer(request, reply);
    if (!user) return reply;
    const result = await cancelEvent(request.params.id, user.id);
    if (result.ok) return reply.redirect(`/organizer/events/${request.params.id}?flash=cancelled`);
    if (result.reason === 'not_found') {
      const missing = await loadOwned(request.params.id, user, reply);
      if (!missing) return reply;
      return reply;
    }
    const flash = result.reason === 'already_cancelled' ? 'event_cancelled' : 'cannot_cancel';
    return reply.redirect(`/organizer/events/${request.params.id}?flash=${flash}`);
  });

  // R10: check-in com as mensagens exatas, na ordem do brief.
  app.post<{ Params: { id: string }; Body: Record<string, string | undefined> }>(
    '/organizer/events/:id/checkin',
    async (request, reply) => {
      const user = await requireOrganizer(request, reply);
      if (!user) return reply;
      const result = await checkInTicket({
        eventId: request.params.id,
        organizerId: user.id,
        code: request.body?.code ?? '',
      });
      if (!result.ok) {
        const missing = await loadOwned(request.params.id, user, reply);
        if (!missing) return reply;
        return reply;
      }
      const event = await loadOwned(request.params.id, user, reply);
      if (!event) return reply;
      return renderManage(reply, user, event, { checkinMessage: result.message });
    },
  );
}
