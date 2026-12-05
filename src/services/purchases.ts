import { pool, withTransaction, type Queryable } from '../db/pool.ts';
import { maskCardNumber } from '../domain/cards.ts';
import { newTicketCode, newTicketId } from '../domain/ids.ts';
import type { EventStatus } from '../domain/events.ts';
import type { TicketStatus } from '../domain/tickets.ts';

export type PurchaseChannel = 'storefront' | 'partner';

export type PurchasedTicket = {
  id: string;
  code: string;
  eventId: string;
  status: TicketStatus;
  priceCentsAtPurchase: number;
};

export type PurchaseResult =
  | { ok: true; ticket: PurchasedTicket }
  /** R02/R11: inexistente, rascunho ou cancelado. */
  | { ok: false; reason: 'event_not_available' }
  /** R07: lotacao esgotada. */
  | { ok: false; reason: 'sold_out' };

const UNIQUE_VIOLATION = '23505';

/**
 * R06/R07: cria um ingresso pendente que JA ocupa vaga, e responde sem esperar
 * o gateway.
 *
 * A garantia de R07 sob concorrencia vem do bloqueio pessimista da linha do
 * evento: `SELECT ... FOR UPDATE` serializa todas as compras do mesmo evento,
 * entao a contagem de vagas ocupadas lida dentro da transacao nao pode ficar
 * velha entre a leitura e o INSERT. Qualquer compra simultanea fica em espera
 * no lock e so entao recalcula. Nenhuma outra operacao do projeto muda vagas
 * sem antes pegar esse mesmo lock.
 */
export async function purchaseTicket(input: {
  eventId: string;
  buyerEmail: string;
  cardNumber: string;
  channel: PurchaseChannel;
  participantId?: string | null;
}): Promise<PurchaseResult> {
  const cardToken = maskCardNumber(input.cardNumber);

  return withTransaction(async (client) => {
    // 1. Trava a linha do evento. Este e o ponto de serializacao de R07.
    const { rows } = await client.query<{
      id: string;
      status: EventStatus;
      capacity: number;
      price_cents: number;
    }>('SELECT id, status, capacity, price_cents FROM events WHERE id = $1 FOR UPDATE', [
      input.eventId,
    ]);
    const event = rows[0];
    // R02/R11: rascunho, cancelado ou inexistente nao vende.
    if (!event || event.status !== 'published') return { ok: false, reason: 'event_not_available' };

    // 2. Conta vagas ocupadas (R05) ja protegido pelo lock.
    const occupied = await client.query<{ occupied: number }>(
      `SELECT count(*)::int AS occupied
         FROM tickets
        WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
      [input.eventId],
    );
    const occupiedSeats = occupied.rows[0]?.occupied ?? 0;
    // 3. R07: vagas ocupadas nunca passam da lotacao.
    if (occupiedSeats >= event.capacity) return { ok: false, reason: 'sold_out' };

    // 4. R03/R12: congela o preco vigente no momento desta compra.
    const priceCents = event.price_cents;
    const ticketId = newTicketId();

    // 5. Cria o ingresso pendente. Retenta apenas em colisao de codigo (R09).
    let code = '';
    let inserted = false;
    for (let attempt = 0; attempt < 6 && !inserted; attempt += 1) {
      code = newTicketCode();
      await client.query('SAVEPOINT ticket_insert');
      try {
        await client.query(
          `INSERT INTO tickets
             (id, code, event_id, participant_id, buyer_email, channel, status, price_cents_at_purchase)
           VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7)`,
          [
            ticketId,
            code,
            input.eventId,
            input.participantId ?? null,
            input.buyerEmail.trim(),
            input.channel,
            priceCents,
          ],
        );
        await client.query('RELEASE SAVEPOINT ticket_insert');
        inserted = true;
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT ticket_insert');
        if ((error as { code?: string }).code !== UNIQUE_VIOLATION) throw error;
      }
    }
    if (!inserted) throw new Error('nao foi possivel gerar um codigo de ingresso unico');

    // 6. Enfileira o pagamento na MESMA transacao: nenhum job sem ticket e
    //    nenhum ticket pendente sem job.
    await client.query('INSERT INTO payment_jobs (ticket_id, card_token, status) VALUES ($1, $2, $3)', [
      ticketId,
      cardToken,
      'queued',
    ]);

    return {
      ok: true,
      ticket: {
        id: ticketId,
        code,
        eventId: input.eventId,
        status: 'pending',
        priceCentsAtPurchase: priceCents,
      },
    };
  });
}

export type TicketView = {
  id: string;
  code: string;
  eventId: string;
  status: TicketStatus;
  checkedIn: boolean;
  priceCentsAtPurchase: number;
  channel: PurchaseChannel;
  buyerEmail: string;
};

type TicketRow = {
  id: string;
  code: string;
  event_id: string;
  status: TicketStatus;
  checked_in: boolean;
  price_cents_at_purchase: number;
  channel: PurchaseChannel;
  buyer_email: string;
};

function toTicketView(row: TicketRow): TicketView {
  return {
    id: row.id,
    code: row.code,
    eventId: row.event_id,
    status: row.status,
    checkedIn: row.checked_in,
    priceCentsAtPurchase: row.price_cents_at_purchase,
    channel: row.channel,
    buyerEmail: row.buyer_email,
  };
}

const TICKET_COLUMNS =
  'id, code, event_id, status, checked_in, price_cents_at_purchase, channel, buyer_email';

/** Consulta de ingresso de qualquer canal de venda (usada pela API e pela web). */
export async function getTicketById(id: string, db: Queryable = pool): Promise<TicketView | null> {
  const { rows } = await db.query<TicketRow>(
    `SELECT ${TICKET_COLUMNS} FROM tickets WHERE id = $1`,
    [id],
  );
  return rows[0] ? toTicketView(rows[0]) : null;
}

export type ParticipantTicket = TicketView & {
  eventName: string;
  eventStartsAt: Date;
  eventVenue: string;
};

/** R09: "Meus ingressos" com evento, status e codigo de cada ingresso comprado. */
export async function listParticipantTickets(participantId: string): Promise<ParticipantTicket[]> {
  const { rows } = await pool.query<
    TicketRow & { event_name: string; event_starts_at: Date; event_venue: string }
  >(
    `SELECT ${TICKET_COLUMNS.split(', ')
      .map((column) => `t.${column}`)
      .join(', ')},
            e.name AS event_name, e.starts_at AS event_starts_at, e.venue AS event_venue
       FROM tickets t
       JOIN events e ON e.id = t.event_id
      WHERE t.participant_id = $1
      ORDER BY t.created_at DESC, t.id DESC`,
    [participantId],
  );
  return rows.map((row) => ({
    ...toTicketView(row),
    eventName: row.event_name,
    eventStartsAt: row.event_starts_at,
    eventVenue: row.event_venue,
  }));
}

/** Ingressos de um evento, para a pagina de gestao do organizador. */
export async function listEventTickets(eventId: string): Promise<TicketView[]> {
  const { rows } = await pool.query<TicketRow>(
    `SELECT ${TICKET_COLUMNS} FROM tickets WHERE event_id = $1 ORDER BY created_at ASC, id ASC`,
    [eventId],
  );
  return rows.map(toTicketView);
}
