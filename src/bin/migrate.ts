import { runMigrations } from '../db/migrate.ts';
import { closePool, waitForDatabase } from '../db/pool.ts';

await waitForDatabase();
await runMigrations();
await closePool();
