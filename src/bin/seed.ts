import { runMigrations } from '../db/migrate.ts';
import { closePool, waitForDatabase } from '../db/pool.ts';
import { runSeed, SEED_ACCOUNTS } from '../seed/index.ts';

await waitForDatabase();
await runMigrations();
const summary = await runSeed();

console.log('--- seed concluida (credenciais de demonstracao) ---');
for (const account of SEED_ACCOUNTS) {
  console.log(`  ${account.role.padEnd(11)} ${account.email}  senha: ${summary.password}`);
}
console.log(`  chave de parceiro (X-Api-Key): ${summary.apiKey}`);
console.log(
  `  contas criadas agora: ${summary.usersCreated} | ja existentes: ${summary.usersKept}`,
);

await closePool();
