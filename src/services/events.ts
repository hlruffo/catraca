import type pg from 'pg';
import { pool, withTransaction, type Queryable } from '../db/pool.ts';
import { newEventId } from '../domain/ids.ts';
import {
  capacityChangeIsAllowed,
  validateEventInput,
  type EventInputErrors,
  type EventRecord,
  type EventStatus,
  type RawEventInput,
} from '../domain/events.ts';
import { availableSeats } from '../domain/tickets.ts';

type EventRow = {
  id: string;
  organizer_id: string;
  name: string;
  starts_at: Date;
  venue: string;
  capacity: number;
  price_cents: number;
  status: EventStatus;
  published_at: Date | null;
  cancelled_at: Date | null;
};

const EVENT_COLUMNS = `
  id, organizer_id, name, starts_at, venue, capacity, price_cents, status, published_at, cancelled_at
`;

function toEvent(row: EventRow): EventRecord {
  return {
    id: row.id,
    organizerId: row.organizer_id,
    name: row.name,
    startsAt: row.starts_at,
    venue: row.venue,
    capacity: row.capacity,
    priceCents: row.price_cents,
    status: row.status,
    publishedAt: row.published_at,
    cancelledAt: row.cancelled_at,
  };
}

/** R05: vagas ocupadas = ingressos pendentes + confirmados. */
export async function countOccupiedSeats(eventId: string, db: Queryable = pool): Promise<number> {
  const { rows } = await db.query<{ occupied: number }>(
    `SELECT count(*)::int AS occupied
       FROM tickets
      WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
    [eventId],
  );
  return rows[0]?.occupied ?? 0;
}

export type EventWithSeats = EventRecord & { occupiedSeats: number; availableSeats: number };

async function withSeats(event: EventRecord, db: Queryable): Promise<EventWithSeats> {
  const occupiedSeats = await countOccupiedSeats(event.id, db);
  return {
    ...event,
    occupiedSeats,
    availableSeats: availableSeats({
      capacity: event.capacity,
      occupiedSeats,
      eventStatus: event.status,
    }),
  };
}

export async function getEventById(id: string, db: Queryable = pool): Promise<EventRecord | null> {
  const { rows } = await db.query<EventRow>(`SELECT ${EVENT_COLUMNS} FROM events WHERE id = $1`, [id]);
  return rows[0] ? toEvent(rows[0]) : null;
}

/**
 * R13: carrega um evento apenas se pertencer ao organizador informado. Quando
 * nao pertence, devolve `null` — o chamador responde como "nao encontrado" e
 * nenhum dado do evento vaza.
 */
export async function getOwnedEvent(
  eventId: string,
  organizerId: string,
  db: Queryable = pool,
): Promise<EventWithSeats | null> {
  const { rows } = await db.query<EventRow>(
    `SELECT ${EVENT_COLUMNS} FROM events WHERE id = $1 AND organizer_id = $2`,
    [eventId, organizerId],
  );
  if (!rows[0]) return null;
  return withSeats(toEvent(rows[0]), db);
}

/** R13: lista apenas os eventos do proprio organizador. */
export async function listOrganizerEvents(organizerId: string): Promise<EventWithSeats[]> {
  const { rows } = await pool.query<EventRow>(
    `SELECT ${EVENT_COLUMNS} FROM events WHERE organizer_id = $1 ORDER BY starts_at ASC, id ASC`,
    [organizerId],
  );
  return Promise.all(rows.map((row) => withSeats(toEvent(row), pool)));
}

/**
 * R02: vitrine e listagem da API mostram apenas eventos publicados e nao
 * cancelados. Mesma consulta serve aos dois canais.
 */
export async function listEventsOnSale(): Promise<EventWithSeats[]> {
  const { rows } = await pool.query<EventRow & { occupied: number }>(
    `SELECT ${EVENT_COLUMNS},
            (SELECT count(*)::int FROM tickets t
              WHERE t.event_id = e.id AND t.status IN ('pending', 'confirmed')) AS occupied
       FROM events e
      WHERE e.status = 'published'
      ORDER BY e.starts_at ASC, e.id ASC`,
  );
  return rows.map((row) => {
    const event = toEvent(row);
    return {
      ...event,
      occupiedSeats: row.occupied,
      availableSeats: availableSeats({
        capacity: event.capacity,
        occupiedSeats: row.occupied,
        eventStatus: event.status,
      }),
    };
  });
}

export async function getEventOnSale(id: string): Promise<EventWithSeats | null> {
  const event = await getEventById(id);
  if (!event || event.status !== 'published') return null;
  return withSeats(event, pool);
}

export type CreateEventResult =
  | { ok: true; event: EventRecord }
  | { ok: false; errors: EventInputErrors };

/** R01/R02: evento nasce como rascunho, com data de inicio no futuro. */
export async function createEvent(
  organizerId: string,
  input: RawEventInput,
  now: Date = new Date(),
): Promise<CreateEventResult> {
  const validated = validateEventInput(input, now);
  if (!validated.ok) return { ok: false, errors: validated.errors };

  const id = newEventId();
  const { rows } = await pool.query<EventRow>(
    `INSERT INTO events (id, organizer_id, name, starts_at, venue, capacity, price_cents, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft')
     RETURNING ${EVENT_COLUMNS}`,
    [
      id,
      organizerId,
      validated.value.name,
      validated.value.startsAt.toISOString(),
      validated.value.venue,
      validated.value.capacity,
      validated.value.priceCents,
    ],
  );
  return { ok: true, event: toEvent(rows[0] as EventRow) };
}

export type UpdateEventFailure =
  | { reason: 'not_found' }
  | { reason: 'cancelled' }
  | { reason: 'invalid'; errors: EventInputErrors };

export type UpdateEventResult = { ok: true; event: EventRecord } | ({ ok: false } & UpdateEventFailure);

/**
 * R01/R03/R11: edicao exige data futura, nunca deixa a lotacao abaixo das vagas
 * ocupadas e nao e permitida em evento cancelado. A mudanca de preco vale apenas
 * para compras posteriores, porque cada ticket congela o preco da sua compra.
 */
export async function updateEvent(
  eventId: string,
  organizerId: string,
  input: RawEventInput,
  now: Date = new Date(),
): Promise<UpdateEventResult> {
  const validated = validateEventInput(input, now);

  return withTransaction(async (client) => {
    const current = await lockOwnedEvent(client, eventId, organizerId);
    if (!current) return { ok: false, reason: 'not_found' };
    // R11: cancelamento irreversivel — nao edita nem republica.
    if (current.status === 'cancelled') return { ok: false, reason: 'cancelled' };
    if (!validated.ok) return { ok: false, reason: 'invalid', errors: validated.errors };

    const occupied = await countOccupiedSeats(eventId, client);
    if (!capacityChangeIsAllowed(validated.value.capacity, occupied)) {
      return {
        ok: false,
        reason: 'invalid',
        errors: {
          capacity: `A lotacao nao pode ficar abaixo das ${occupied} vaga(s) ja ocupada(s).`,
        },
      };
    }

    const { rows } = await client.query<EventRow>(
      `UPDATE events
          SET name = $3, starts_at = $4, venue = $5, capacity = $6, price_cents = $7, updated_at = now()
        WHERE id = $1 AND organizer_id = $2
        RETURNING ${EVENT_COLUMNS}`,
      [
        eventId,
        organizerId,
        validated.value.name,
        validated.value.startsAt.toISOString(),
        validated.value.venue,
        validated.value.capacity,
        validated.value.priceCents,
      ],
    );
    return { ok: true, event: toEvent(rows[0] as EventRow) };
  });
}

/**
 * Bloqueia a linha do evento do proprio organizador. Toda operacao que muda
 * vagas ou status bloqueia o evento primeiro: e a ordem de lock unica do
 * projeto (events -> tickets), o que evita deadlock.
 */
async function lockOwnedEvent(
  client: pg.PoolClient,
  eventId: string,
  organizerId: string,
): Promise<EventRecord | null> {
  const { rows } = await client.query<EventRow>(
    `SELECT ${EVENT_COLUMNS} FROM events WHERE id = $1 AND organizer_id = $2 FOR UPDATE`,
    [eventId, organizerId],
  );
  return rows[0] ? toEvent(rows[0]) : null;
}

export type PublishResult =
  | { ok: true; event: EventRecord }
  | { ok: false; reason: 'not_found' | 'cancelled' | 'already_published' | 'start_in_past' };

/** R02/R11: publica um rascunho; evento cancelado nunca volta. */
export async function publishEvent(
  eventId: string,
  organizerId: string,
  now: Date = new Date(),
): Promise<PublishResult> {
  return withTransaction(async (client) => {
    const current = await lockOwnedEvent(client, eventId, organizerId);
    if (!current) return { ok: false, reason: 'not_found' };
    if (current.status === 'cancelled') return { ok: false, reason: 'cancelled' };
    if (current.status === 'published') return { ok: false, reason: 'already_published' };
    if (current.startsAt.getTime() <= now.getTime()) return { ok: false, reason: 'start_in_past' };

    const { rows } = await client.query<EventRow>(
      `UPDATE events SET status = 'published', published_at = now(), updated_at = now()
        WHERE id = $1 RETURNING ${EVENT_COLUMNS}`,
      [eventId],
    );
    return { ok: true, event: toEvent(rows[0] as EventRow) };
  });
}

export type CancelResult =
  | { ok: true; refunded: number; cancelled: number }
  | { ok: false; reason: 'not_found' | 'already_cancelled' | 'not_published' };

/**
 * R11: cancelamento irreversivel de evento publicado. Na mesma transacao os
 * confirmados viram estornados e os pendentes viram cancelados — o efeito e
 * imediato, muito dentro dos 10 segundos exigidos. A resposta do gateway que
 * chegar depois nao reverte nada, porque `cancelled` e `refunded` sao estados
 * terminais e o worker so aplica resultado em ticket ainda `pending`.
 */
export async function cancelEvent(eventId: string, organizerId: string): Promise<CancelResult> {
  return withTransaction(async (client) => {
    const current = await lockOwnedEvent(client, eventId, organizerId);
    if (!current) return { ok: false, reason: 'not_found' };
    if (current.status === 'cancelled') return { ok: false, reason: 'already_cancelled' };
    if (current.status !== 'published') return { ok: false, reason: 'not_published' };

    await client.query(
      `UPDATE events SET status = 'cancelled', cancelled_at = now(), updated_at = now() WHERE id = $1`,
      [eventId],
    );

    const refunded = await client.query(
      `UPDATE tickets SET status = 'refunded', updated_at = now()
        WHERE event_id = $1 AND status = 'confirmed'`,
      [eventId],
    );
    const cancelled = await client.query(
      `UPDATE tickets SET status = 'cancelled', updated_at = now()
        WHERE event_id = $1 AND status = 'pending'`,
      [eventId],
    );

    return { ok: true, refunded: refunded.rowCount ?? 0, cancelled: cancelled.rowCount ?? 0 };
  });
}
