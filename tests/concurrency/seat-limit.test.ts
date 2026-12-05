import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { closePool, pool } from '../../src/db/pool.ts';
import {
  BASE_URL,
  CARD_APPROVE_FAST,
  createPublishedEvent,
  dashboard,
  listPartnerEvents,
  loginAs,
  ORGANIZER_A,
  PARTNER_KEY,
  waitUntil,
  type Client,
} from '../helpers/http.ts';

const CAPACITY = 5;
const REQUESTS = 30;
/** Teste de concorrência que passa uma vez não prova nada: repetimos em eventos novos. */
const ROUNDS = Number.parseInt(process.env.CONCURRENCY_ROUNDS ?? '4', 10);

type RoundResult = { eventId: string; accepted: number; soldOut: number; others: number[] };

/** Dispara REQUESTS compras realmente simultâneas e conta os status HTTP. */
async function burst(eventId: string): Promise<RoundResult> {
  const start = Promise.withResolvers<void>();

  const calls = Array.from({ length: REQUESTS }, (_, index) =>
    (async () => {
      // Todas as requisições ficam prontas e só então partem juntas.
      await start.promise;
      const response = await fetch(`${BASE_URL}/api/partner/events/${eventId}/purchases`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': PARTNER_KEY },
        body: JSON.stringify({
          buyerEmail: `carga${index}@example.com`,
          cardNumber: CARD_APPROVE_FAST,
        }),
      });
      return response.status;
    })(),
  );

  start.resolve();
  const statuses = await Promise.all(calls);

  return {
    eventId,
    accepted: statuses.filter((status) => status === 202).length,
    soldOut: statuses.filter((status) => status === 409).length,
    others: statuses.filter((status) => status !== 202 && status !== 409),
  };
}

async function occupiedSeats(eventId: string): Promise<number> {
  const { rows } = await pool.query<{ occupied: number }>(
    `SELECT count(*)::int AS occupied
       FROM tickets
      WHERE event_id = $1 AND status IN ('pending', 'confirmed')`,
    [eventId],
  );
  return rows[0]?.occupied ?? 0;
}

async function ticketsCreated(eventId: string): Promise<number> {
  const { rows } = await pool.query<{ total: number }>(
    'SELECT count(*)::int AS total FROM tickets WHERE event_id = $1',
    [eventId],
  );
  return rows[0]?.total ?? 0;
}

describe('R07 — lotação sob compras simultâneas', () => {
  test(`${ROUNDS} rodadas de ${REQUESTS} compras simultâneas em eventos novos de lotação ${CAPACITY}`, async (t) => {
    const organizer: Client = await loginAs(ORGANIZER_A);
    const results: RoundResult[] = [];

    for (let round = 1; round <= ROUNDS; round += 1) {
      const eventId = await createPublishedEvent(organizer, {
        name: `Carga ${round} — lotação ${CAPACITY}`,
        capacity: CAPACITY,
        price: '10,00',
      });

      const result = await burst(eventId);
      results.push(result);
      t.diagnostic(
        `rodada ${round} (${eventId}): 202=${result.accepted} 409=${result.soldOut} outros=${JSON.stringify(result.others)}`,
      );

      assert.deepEqual(result.others, [], 'nenhuma resposta fora de 202/409 é aceitável');
      assert.equal(result.accepted, CAPACITY, `esperava exatamente ${CAPACITY} respostas 202`);
      assert.equal(result.soldOut, REQUESTS - CAPACITY, `esperava exatamente ${REQUESTS - CAPACITY} respostas 409`);

      // Nenhum ingresso além da lotação foi criado, nem como pendente.
      assert.equal(await ticketsCreated(eventId), CAPACITY, 'foram criados ingressos além da lotação');
      assert.ok((await occupiedSeats(eventId)) <= CAPACITY);

      // A listagem da API já reflete lotação cheia.
      const listed = (await listPartnerEvents()).find((event) => event.id === eventId);
      assert.equal(listed?.availableSeats, 0);

      // R12: em até 10 segundos o painel mostra Confirmados 5 e Vagas disponíveis 0.
      const panel = await waitUntil(
        () => dashboard(organizer, eventId),
        (value) => value.confirmed === String(CAPACITY),
        { timeoutMs: 10_000, label: `painel da rodada ${round} confirmar ${CAPACITY}` },
      );
      assert.equal(panel.confirmed, String(CAPACITY));
      assert.equal(panel.availableSeats, '0');
      assert.equal(panel.pending, '0');
    }

    assert.equal(
      new Set(results.map((result) => result.eventId)).size,
      ROUNDS,
      'cada rodada precisa usar um evento novo',
    );

    await closePool();
  });
});
