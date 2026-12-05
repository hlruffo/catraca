import { withTransaction } from '../db/pool.ts';
import { normalizeTicketCode } from '../domain/ids.ts';
import type { EventStatus } from '../domain/events.ts';
import {
  checkinMessage,
  resolveCheckin,
  type CheckinOutcome,
  type TicketStatus,
} from '../domain/tickets.ts';

export type CheckinResult =
  | { ok: true; outcome: CheckinOutcome; message: string }
  /** R13: o evento nao existe ou nao e do organizador autenticado. */
  | { ok: false; reason: 'event_not_owned' };

/**
 * R10: avalia o codigo informado na pagina de gestao. A ordem das situacoes e a
 * do brief e esta codificada em `resolveCheckin`; aqui fica apenas o efeito.
 *
 * Ordem de lock events -> tickets, igual ao resto do projeto.
 */
export async function checkInTicket(input: {
  eventId: string;
  organizerId: string;
  code: string;
}): Promise<CheckinResult> {
  const code = normalizeTicketCode(input.code);

  return withTransaction(async (client) => {
    const eventRows = await client.query<{ id: string; status: EventStatus }>(
      'SELECT id, status FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE',
      [input.eventId, input.organizerId],
    );
    const event = eventRows.rows[0];
    if (!event) return { ok: false, reason: 'event_not_owned' };

    const ticketRows = await client.query<{
      id: string;
      event_id: string;
      status: TicketStatus;
      checked_in: boolean;
    }>('SELECT id, event_id, status, checked_in FROM tickets WHERE code = $1 FOR UPDATE', [code]);
    const ticket = ticketRows.rows[0];

    const outcome = resolveCheckin(
      ticket
        ? {
            found: true,
            belongsToEvent: ticket.event_id === event.id,
            eventCancelled: event.status === 'cancelled',
            status: ticket.status,
            checkedIn: ticket.checked_in,
          }
        : { found: false },
    );

    if (outcome === 'allowed' && ticket) {
      await client.query(
        'UPDATE tickets SET checked_in = true, checked_in_at = now(), updated_at = now() WHERE id = $1',
        [ticket.id],
      );
    }

    return { ok: true, outcome, message: checkinMessage(outcome) };
  });
}
