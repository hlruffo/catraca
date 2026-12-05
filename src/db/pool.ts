import pg from 'pg';
import { config } from '../config.ts';

/**
 * `priceCents`, `capacity` e contadores vem de colunas `integer`/`bigint`.
 * O driver devolve `bigint` (OID 20) como string; convertemos para number porque
 * todos os valores do dominio cabem com folga em um inteiro seguro de JS.
 */
pg.types.setTypeParser(20, (value) => Number.parseInt(value, 10));
/** `numeric` (OID 1700) nao e usado no schema, mas deixamos explicito o parse. */
pg.types.setTypeParser(1700, (value) => Number.parseFloat(value));

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  max: config.databasePoolMax,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 15_000,
});

export type Queryable = Pick<pg.PoolClient, 'query'>;

/**
 * Executa `fn` dentro de uma transacao. Faz rollback em qualquer erro e sempre
 * devolve a conexao ao pool.
 */
export async function withTransaction<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* conexao ja invalida: o release abaixo a descarta */
    }
    throw error;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}

/** Espera o Postgres aceitar conexoes. Usado pelas entradas de migrate/seed/api. */
export async function waitForDatabase(timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      const client = await pool.connect();
      try {
        await client.query('SELECT 1');
        return;
      } finally {
        client.release();
      }
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error(`banco indisponivel apos ${timeoutMs}ms: ${String(lastError)}`);
}
