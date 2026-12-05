import { withTransaction } from '../db/pool.ts';
import { canTransition, type TicketStatus } from '../domain/tickets.ts';
import type { GatewayResult } from '../gateway/simulator.ts';

export type PaymentJob = {
  id: number;
  ticketId: string;
  cardToken: string;
  attempts: number;
};

/**
 * Reserva ate `limit` jobs para este worker. `FOR UPDATE SKIP LOCKED` permite
 * varios workers (ou varias tarefas do mesmo worker) sem processar o mesmo job
 * duas vezes.
 */
export async function claimJobs(limit: number): Promise<PaymentJob[]> {
  if (limit <= 0) return [];
  return withTransaction(async (client) => {
    const { rows } = await client.query<{
      id: number;
      ticket_id: string;
      card_token: string;
      attempts: number;
    }>(
      `UPDATE payment_jobs
          SET status = 'processing', attempts = attempts + 1, claimed_at = now(), updated_at = now()
        WHERE id IN (
          SELECT id FROM payment_jobs
           WHERE status = 'queued'
           ORDER BY id
           FOR UPDATE SKIP LOCKED
           LIMIT $1
        )
        RETURNING id, ticket_id, card_token, attempts`,
      [limit],
    );
    return rows.map((row) => ({
      id: row.id,
      ticketId: row.ticket_id,
      cardToken: row.card_token,
      attempts: row.attempts,
    }));
  });
}

export type AppliedEffect = 'confirmed' | 'declined' | 'ignored_late';

/**
 * R08/R11: aplica o resultado do gateway.
 *
 * O ticket so muda se ainda estiver `pending`. Se o evento foi cancelado no meio
 * do caminho, o ticket ja esta `cancelled` ou `refunded` (estados terminais) e a
 * resposta tardia e registrada como `ignored_late`, sem alterar status algum.
 *
 * A ordem de lock e sempre events -> tickets, igual a compra, a edicao e o
 * cancelamento, o que elimina deadlock.
 */
export async function applyGatewayResult(
  job: PaymentJob,
  result: GatewayResult,
): Promise<{ effect: AppliedEffect; previousStatus: TicketStatus | null }> {
  return withTransaction(async (client) => {
    const owner = await client.query<{ event_id: string }>(
      'SELECT event_id FROM tickets WHERE id = $1',
      [job.ticketId],
    );
    const eventId = owner.rows[0]?.event_id;
    if (!eventId) {
      await finishJob(client, job.id, result, 'ignored_late', null);
      return { effect: 'ignored_late', previousStatus: null };
    }

    await client.query('SELECT id FROM events WHERE id = $1 FOR UPDATE', [eventId]);

    const current = await client.query<{ status: TicketStatus }>(
      'SELECT status FROM tickets WHERE id = $1 FOR UPDATE',
      [job.ticketId],
    );
    const previousStatus = current.rows[0]?.status ?? null;

    const target: TicketStatus = result === 'approved' ? 'confirmed' : 'declined';
    if (previousStatus === null || !canTransition(previousStatus, target)) {
      await finishJob(client, job.id, result, 'ignored_late', previousStatus);
      return { effect: 'ignored_late', previousStatus };
    }

    // R08: aprovado -> confirmado; recusado -> recusado e a vaga e liberada
    // (a vaga volta porque `declined` nao conta em R05).
    await client.query('UPDATE tickets SET status = $2, updated_at = now() WHERE id = $1', [
      job.ticketId,
      target,
    ]);
    await finishJob(client, job.id, result, target, previousStatus);
    return { effect: target, previousStatus };
  });
}

async function finishJob(
  client: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  jobId: number,
  result: GatewayResult,
  effect: AppliedEffect,
  previousStatus: TicketStatus | null,
): Promise<void> {
  await client.query(
    `UPDATE payment_jobs
        SET status = 'done', gateway_result = $2, applied_effect = $3,
            finished_at = now(), updated_at = now(),
            last_error = $4
      WHERE id = $1`,
    [
      jobId,
      result,
      effect,
      effect === 'ignored_late' ? `resposta tardia ignorada (status=${previousStatus ?? 'inexistente'})` : null,
    ],
  );
}

/** Devolve o job para a fila (erro transitorio do gateway). */
export async function requeueJob(jobId: number, error: string): Promise<void> {
  await withTransaction(async (client) => {
    await client.query(
      `UPDATE payment_jobs
          SET status = 'queued', last_error = $2, updated_at = now()
        WHERE id = $1`,
      [jobId, error.slice(0, 500)],
    );
  });
}

/**
 * Tentativas esgotadas: trata como recusa para nao deixar a vaga presa em um
 * ingresso pendente eterno, e registra o erro.
 */
export async function failJob(job: PaymentJob, error: string): Promise<AppliedEffect> {
  const applied = await applyGatewayResult(job, 'declined');
  await withTransaction(async (client) => {
    await client.query(
      `UPDATE payment_jobs SET status = 'failed', last_error = $2, updated_at = now() WHERE id = $1`,
      [job.id, `tentativas esgotadas: ${error.slice(0, 400)}`],
    );
  });
  return applied.effect;
}
