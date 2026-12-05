import assert from 'node:assert/strict';
import test, { after, describe } from 'node:test';
import { closePool, pool } from '../../src/db/pool.ts';
import { runMigrations } from '../../src/db/migrate.ts';
import { runSeed, SEED_ACCOUNTS } from '../../src/seed/index.ts';
import {
  BASE_URL,
  buyViaPartner,
  cancelEvent,
  CARD_APPROVE_SLOW,
  createPublishedEvent,
  loginAs,
  ORGANIZER_A,
  ORGANIZER_B,
  PARTICIPANT,
  ticketStatus,
  waitForTicketStatus,
  waitUntil,
} from '../helpers/http.ts';

after(async () => {
  await closePool();
});

describe('harness — seed idempotente', () => {
  test('a seed roda de novo sem erro e sem duplicar contas', async () => {
    const before = await pool.query<{ total: number }>('SELECT count(*)::int AS total FROM users');

    const first = await runSeed(() => {});
    const second = await runSeed(() => {});

    const after = await pool.query<{ total: number }>('SELECT count(*)::int AS total FROM users');
    assert.equal(after.rows[0]?.total, before.rows[0]?.total, 'a seed duplicou usuários');
    assert.equal(first.usersCreated, 0, 'as contas da seed já deveriam existir');
    assert.equal(second.usersCreated, 0);
    assert.equal(second.usersKept, SEED_ACCOUNTS.length);
  });

  test('a seed cria dois organizadores e um participante', async () => {
    const { rows } = await pool.query<{ role: string; total: number }>(
      `SELECT role, count(*)::int AS total
         FROM users
        WHERE lower(email) = ANY($1::text[])
        GROUP BY role`,
      [SEED_ACCOUNTS.map((account) => account.email.toLowerCase())],
    );
    const byRole = Object.fromEntries(rows.map((row) => [row.role, row.total]));
    assert.equal(byRole.organizer, 2);
    assert.equal(byRole.participant, 1);
  });

  test('as credenciais da seed continuam funcionando depois de reexecutar a seed', async () => {
    for (const email of [ORGANIZER_A, ORGANIZER_B, PARTICIPANT]) {
      const client = await loginAs(email);
      const target = email === PARTICIPANT ? '/my-tickets' : '/organizer';
      assert.equal((await client.get(target)).status, 200, `${email} não conseguiu entrar`);
    }
  });

  test('migrations são idempotentes', async () => {
    const applied = await runMigrations(() => {});
    assert.deepEqual(applied, [], 'migrations foram reaplicadas');
  });

  test('a chave de parceiro da seed está no banco', async () => {
    const { rows } = await pool.query<{ total: number }>(
      'SELECT count(*)::int AS total FROM partner_api_keys',
    );
    assert.ok((rows[0]?.total ?? 0) >= 1);
  });

  test('o endpoint de saúde responde', async () => {
    const response = await fetch(`${BASE_URL}/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok', service: 'catraca-api' });
  });
});

describe('harness — nenhum PAN de cartão é persistido', () => {
  test('payment_jobs guarda apenas token mascarado', async () => {
    const { rows } = await pool.query<{ card_token: string }>(
      'SELECT card_token FROM payment_jobs LIMIT 200',
    );
    assert.ok(rows.length > 0, 'nenhum job de pagamento encontrado para inspecionar');
    for (const row of rows) {
      assert.match(row.card_token, /^\*{12}\d{4}$/, `token não mascarado: ${row.card_token}`);
    }
  });

  test('não existe coluna de cartão em tickets', async () => {
    const { rows } = await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'tickets'`,
    );
    const names = rows.map((row) => row.column_name);
    // Compara por segmento do nome: "participant_id" contem "pan" e nao e cartao.
    const forbidden = /(^|_)(card|cartao|cartão|pan|cvv|cvc)(_|$)/i;
    const offenders = names.filter((name) => forbidden.test(name));
    assert.deepEqual(offenders, [], `coluna suspeita de guardar cartao em tickets: ${offenders}`);
  });
});

describe('harness — invariante de lotação em todos os eventos', () => {
  test('nenhum evento tem vagas ocupadas acima da lotação (R07)', async () => {
    const { rows } = await pool.query<{ id: string; capacity: number; occupied: number }>(
      `SELECT e.id,
              e.capacity,
              (SELECT count(*)::int FROM tickets t
                WHERE t.event_id = e.id AND t.status IN ('pending', 'confirmed')) AS occupied
         FROM events e`,
    );
    for (const row of rows) {
      assert.ok(
        row.occupied <= row.capacity,
        `evento ${row.id} vendeu ${row.occupied} para lotação ${row.capacity}`,
      );
    }
  });

  test('nenhum ingresso de evento cancelado ficou pendente ou confirmado (R11)', async () => {
    const { rows } = await pool.query<{ total: number }>(
      `SELECT count(*)::int AS total
         FROM tickets t
         JOIN events e ON e.id = t.event_id
        WHERE e.status = 'cancelled' AND t.status IN ('pending', 'confirmed')`,
    );
    assert.equal(rows[0]?.total, 0);
  });

  test('todo ingresso pendente tem um job de pagamento', async () => {
    const { rows } = await pool.query<{ total: number }>(
      `SELECT count(*)::int AS total
         FROM tickets t
    LEFT JOIN payment_jobs j ON j.ticket_id = t.id
        WHERE j.id IS NULL`,
    );
    assert.equal(rows[0]?.total, 0, 'existe ingresso sem job de pagamento');
  });

  test('a resposta tardia do gateway é registrada como ignored_late, sem mexer no ingresso', async () => {
    const organizer = await loginAs(ORGANIZER_A);
    const eventId = await createPublishedEvent(organizer, {
      name: 'Resposta tardia auditada',
      capacity: 2,
      price: '10,00',
    });
    const slow = await buyViaPartner(eventId, CARD_APPROVE_SLOW, 'tardia@example.com');

    const cancel = await cancelEvent(organizer, eventId);
    assert.equal(cancel.status, 302);
    assert.equal(await waitForTicketStatus(slow.ticketId, 'cancelled', 10_000), 'cancelled');

    // Espera o gateway responder (cartão lento) e o worker registrar o efeito.
    const job = await waitUntil(
      async () => {
        const { rows } = await pool.query<{ status: string; applied_effect: string | null; gateway_result: string | null }>(
          'SELECT status, applied_effect, gateway_result FROM payment_jobs WHERE ticket_id = $1',
          [slow.ticketId],
        );
        return rows[0] ?? null;
      },
      (row) => row?.status === 'done',
      // The default gateway takes up to 40s; gates use the fast profile, but
      // running this integration suite against the product stack must work too.
      { timeoutMs: 45_000, label: 'job do cartão lento concluir' },
    );

    assert.equal(job?.gateway_result, 'approved', 'o gateway aprovou, como manda a tabela');
    assert.equal(job?.applied_effect, 'ignored_late', 'a aprovação tardia deveria ter sido ignorada');
    assert.equal(await ticketStatus(slow.ticketId), 'cancelled');
  });
});
