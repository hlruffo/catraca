import { config } from '../config.ts';
import { pool } from '../db/pool.ts';
import { newApiKeyId, newUserId } from '../domain/ids.ts';
import { hashPassword } from '../services/passwords.ts';

export type SeedAccount = { role: 'organizer' | 'participant'; name: string; email: string };

/**
 * Contas de demonstração. A seed cria dois organizadores e um participante
 * (contas de organizador não são criadas pelo produto). Todas usam a mesma
 * senha de demonstração, documentada no README.
 */
export const SEED_ACCOUNTS: SeedAccount[] = [
  { role: 'organizer', name: 'Organizador A — Ana', email: 'ana@catraca.test' },
  { role: 'organizer', name: 'Organizador B — Bruno', email: 'bruno@catraca.test' },
  { role: 'participant', name: 'Participante — Carla', email: 'carla@catraca.test' },
];

export const SEED_PARTNER_KEY_NAME = 'Parceiro de demonstração';

export type SeedSummary = {
  usersCreated: number;
  usersKept: number;
  partnerKeys: number;
  password: string;
  apiKey: string;
};

/**
 * Seed IDEMPOTENTE: pode rodar quantas vezes quiser.
 *
 * - usuários: `ON CONFLICT (lower(email))` não faz nada, preservando o id e o
 *   hash de senha já existentes (sessões e eventos continuam válidos);
 * - chave de parceiro: `ON CONFLICT (api_key)` apenas atualiza o nome.
 *
 * Nenhum evento ou ingresso é criado: o fluxo do avaliador começa de um estado
 * em que só existem contas.
 */
export async function runSeed(log: (message: string) => void = console.log): Promise<SeedSummary> {
  const passwordHash = await hashPassword(config.seedPassword);
  let usersCreated = 0;

  for (const account of SEED_ACCOUNTS) {
    const { rowCount } = await pool.query(
      `INSERT INTO users (id, role, name, email, password_hash)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (lower(email)) DO NOTHING`,
      [newUserId(), account.role, account.name, account.email, passwordHash],
    );
    if (rowCount && rowCount > 0) {
      usersCreated += 1;
      log(`conta criada: ${account.email} (${account.role})`);
    } else {
      log(`conta já existente, preservada: ${account.email}`);
    }
  }

  await pool.query(
    `INSERT INTO partner_api_keys (id, name, api_key)
     VALUES ($1, $2, $3)
     ON CONFLICT (api_key) DO UPDATE SET name = EXCLUDED.name`,
    [newApiKeyId(), SEED_PARTNER_KEY_NAME, config.partnerApiKey],
  );
  log(`chave de parceiro garantida: ${config.partnerApiKey}`);

  const { rows } = await pool.query<{ users: number; keys: number }>(
    `SELECT (SELECT count(*)::int FROM users)            AS users,
            (SELECT count(*)::int FROM partner_api_keys) AS keys`,
  );

  return {
    usersCreated,
    usersKept: SEED_ACCOUNTS.length - usersCreated,
    partnerKeys: rows[0]?.keys ?? 0,
    password: config.seedPassword,
    apiKey: config.partnerApiKey,
  };
}
