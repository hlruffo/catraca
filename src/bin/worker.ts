import { closePool, waitForDatabase } from '../db/pool.ts';
import { runMigrations } from '../db/migrate.ts';
import { startWorker } from '../worker/index.ts';

await waitForDatabase();
await runMigrations();

const worker = startWorker();

async function shutdown(signal: string): Promise<void> {
  console.log(JSON.stringify({ level: 'info', msg: 'encerrando worker', signal }));
  await worker.stop();
  await closePool();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
