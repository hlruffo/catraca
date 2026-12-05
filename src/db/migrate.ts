import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, withTransaction } from './pool.ts';

const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

/**
 * Aplica as migrations pendentes. Idempotente: cada arquivo e registrado em
 * `schema_migrations` e nunca reaplicado. Seguro em execucoes concorrentes
 * porque toda a rotina roda sob um advisory lock.
 */
export async function runMigrations(log: (message: string) => void = console.log): Promise<string[]> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id         text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  const files = (await readdir(migrationsDir)).filter((file) => file.endsWith('.sql')).sort();
  const applied: string[] = [];

  await withTransaction(async (client) => {
    // Evita que api/worker/seed apliquem a mesma migration ao mesmo tempo.
    await client.query('SELECT pg_advisory_xact_lock($1)', [8_234_911]);

    const { rows } = await client.query<{ id: string }>('SELECT id FROM schema_migrations');
    const done = new Set(rows.map((row) => row.id));

    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(migrationsDir, file), 'utf8');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (id) VALUES ($1)', [file]);
      applied.push(file);
      log(`migration aplicada: ${file}`);
    }
  });

  if (applied.length === 0) log('nenhuma migration pendente');
  return applied;
}
