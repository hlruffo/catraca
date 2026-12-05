import { config } from '../config.ts';
import { runMigrations } from '../db/migrate.ts';
import { closePool, waitForDatabase } from '../db/pool.ts';
import { buildServer } from '../http/server.ts';

await waitForDatabase();
// Idempotente: garante o schema mesmo se a api subir antes do job de migracao.
await runMigrations((message) => console.log(message));

const app = await buildServer();
await app.listen({ port: config.httpPort, host: config.httpHost });

async function shutdown(signal: string): Promise<void> {
  app.log.info({ msg: 'encerrando api', signal });
  await app.close();
  await closePool();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
