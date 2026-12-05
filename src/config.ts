/**
 * Configuracao central. Todos os valores sensiveis sao de demonstracao:
 * o gateway de pagamento e simulado e nao existe nenhuma chave real no projeto.
 */

function env(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value === '' ? fallback : value;
}

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export type LatencyProfile = 'default' | 'fast';

export const config = {
  /** Porta HTTP do produto (vitrine + area de organizador + API de parceiros). */
  httpPort: envInt('PORT', 3000),
  httpHost: env('HOST', '0.0.0.0'),

  databaseUrl: env('DATABASE_URL', 'postgres://catraca:catraca@localhost:5432/catraca'),
  databasePoolMax: envInt('DATABASE_POOL_MAX', 24),

  /** Fuso usado para interpretar e formatar datas de evento. */
  timeZone: env('APP_TIME_ZONE', 'America/Sao_Paulo'),

  /** Chave de parceiro de demonstracao (documentada no README e criada pela seed). */
  partnerApiKey: env('PARTNER_API_KEY', 'catraca_demo_partner_key'),

  /** Segredo de assinatura do cookie de sessao. Valor de demonstracao. */
  sessionSecret: env('SESSION_SECRET', 'catraca-demo-session-secret'),
  sessionCookieName: 'catraca_session',
  sessionTtlSeconds: envInt('SESSION_TTL_SECONDS', 60 * 60 * 12),

  /** Senha unica usada pelas contas criadas na seed. Valor de demonstracao. */
  seedPassword: env('SEED_PASSWORD', 'catraca-demo-123'),

  gateway: {
    baseUrl: env('GATEWAY_URL', 'http://localhost:4001'),
    port: envInt('GATEWAY_PORT', 4001),
    /**
     * `default` segue exatamente a tabela de latencias do brief (modo do avaliador).
     * `fast` existe apenas para a suite automatizada e nunca e usado no compose padrao.
     */
    latencyProfile: env('GATEWAY_LATENCY_PROFILE', 'default') as LatencyProfile,
    requestTimeoutMs: envInt('GATEWAY_TIMEOUT_MS', 60_000),
  },

  worker: {
    /** Jobs de pagamento processados ao mesmo tempo. */
    concurrency: envInt('WORKER_CONCURRENCY', 32),
    pollIntervalMs: envInt('WORKER_POLL_INTERVAL_MS', 150),
    maxAttempts: envInt('WORKER_MAX_ATTEMPTS', 3),
  },
} as const;

export type Config = typeof config;
