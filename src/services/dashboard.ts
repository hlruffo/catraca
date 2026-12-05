import { pool } from '../db/pool.ts';
import type { EventStatus } from '../domain/events.ts';
import { availableSeats } from '../domain/tickets.ts';

export type Dashboard = {
  /** R12: confirmados, inclusive os que já passaram pelo check-in. */
  confirmed: number;
  pending: number;
  /** R12: confirmados que já passaram pelo check-in. */
  checkIns: number;
  availableSeats: number;
  /** R03/R12: soma do preco vigente no momento de cada compra confirmada. */
  revenueCents: number;
  refunded: number;
  occupiedSeats: number;
};

/**
 * R12: painel do evento. Conta vendas da vitrine e da API no mesmo lugar porque
 * todo ingresso, de qualquer canal, e a mesma linha em `tickets`.
 */
export async function getDashboard(event: {
  id: string;
  capacity: number;
  status: EventStatus;
}): Promise<Dashboard> {
  const { rows } = await pool.query<{
    confirmed: number;
    pending: number;
    check_ins: number;
    refunded: number;
    revenue_cents: number;
    occupied: number;
  }>(
    `SELECT
       count(*) FILTER (WHERE status = 'confirmed')::int                      AS confirmed,
       count(*) FILTER (WHERE status = 'pending')::int                        AS pending,
       count(*) FILTER (WHERE status = 'confirmed' AND checked_in)::int       AS check_ins,
       count(*) FILTER (WHERE status = 'refunded')::int                       AS refunded,
       COALESCE(sum(price_cents_at_purchase) FILTER (WHERE status = 'confirmed'), 0)::bigint AS revenue_cents,
       count(*) FILTER (WHERE status IN ('pending', 'confirmed'))::int        AS occupied
     FROM tickets
     WHERE event_id = $1`,
    [event.id],
  );

  const row = rows[0] ?? {
    confirmed: 0,
    pending: 0,
    check_ins: 0,
    refunded: 0,
    revenue_cents: 0,
    occupied: 0,
  };

  return {
    confirmed: row.confirmed,
    pending: row.pending,
    checkIns: row.check_ins,
    refunded: row.refunded,
    revenueCents: Number(row.revenue_cents),
    occupiedSeats: row.occupied,
    availableSeats: availableSeats({
      capacity: event.capacity,
      occupiedSeats: row.occupied,
      eventStatus: event.status,
    }),
  };
}
