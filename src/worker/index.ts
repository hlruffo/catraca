import { config } from '../config.ts';
import { cardLast4 } from '../domain/cards.ts';
import type { GatewayResult } from '../gateway/simulator.ts';
import {
  applyGatewayResult,
  claimJobs,
  failJob,
  requeueJob,
  type PaymentJob,
} from '../services/payments.ts';

type Logger = { info: (data: unknown) => void; error: (data: unknown) => void };

const consoleLogger: Logger = {
  info: (data) => console.log(JSON.stringify({ level: 'info', ...(data as object) })),
  error: (data) => console.error(JSON.stringify({ level: 'error', ...(data as object) })),
};

/**
 * Chama o gateway simulado. A resposta leva de 2 a 40 segundos no modo padrão;
 * por isso nenhuma transação de banco fica aberta durante a chamada.
 */
async function authorize(job: PaymentJob): Promise<GatewayResult> {
  const response = await fetch(`${config.gateway.baseUrl}/authorize`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cardToken: job.cardToken }),
    signal: AbortSignal.timeout(config.gateway.requestTimeoutMs),
  });
  if (!response.ok) {
    throw new Error(`gateway respondeu ${response.status}`);
  }
  const data = (await response.json()) as { result?: unknown };
  if (data.result !== 'approved' && data.result !== 'declined') {
    throw new Error(`resposta do gateway inesperada: ${JSON.stringify(data)}`);
  }
  return data.result;
}

/**
 * Worker de pagamento: processo separado que consome a fila `payment_jobs`.
 *
 * O ciclo é dividido em três passos curtos para que a espera do gateway nunca
 * segure um lock de banco:
 *   1. reserva o job (transação curta, `FOR UPDATE SKIP LOCKED`);
 *   2. chama o gateway (sem transação, pode levar 40 s);
 *   3. aplica o resultado (transação curta, só se o ticket ainda estiver pendente).
 */
export function startWorker(options: { logger?: Logger } = {}) {
  const logger = options.logger ?? consoleLogger;
  const inFlight = new Set<Promise<void>>();
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;

  async function process(job: PaymentJob): Promise<void> {
    try {
      const result = await authorize(job);
      const applied = await applyGatewayResult(job, result);
      logger.info({
        msg: 'pagamento processado',
        jobId: job.id,
        ticketId: job.ticketId,
        last4: cardLast4(job.cardToken),
        gatewayResult: result,
        effect: applied.effect,
        previousStatus: applied.previousStatus,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (job.attempts < config.worker.maxAttempts) {
        await requeueJob(job.id, message);
        logger.error({ msg: 'pagamento reenfileirado', jobId: job.id, attempts: job.attempts, error: message });
      } else {
        // R05/R08: em vez de deixar a vaga presa num pendente eterno, trata como recusa.
        const effect = await failJob(job, message);
        logger.error({ msg: 'pagamento falhou em definitivo', jobId: job.id, effect, error: message });
      }
    }
  }

  async function tick(): Promise<void> {
    if (stopped) return;
    const capacity = config.worker.concurrency - inFlight.size;
    if (capacity <= 0) return;
    let jobs: PaymentJob[] = [];
    try {
      jobs = await claimJobs(capacity);
    } catch (error) {
      logger.error({ msg: 'falha ao reservar jobs', error: String(error) });
      return;
    }
    for (const job of jobs) {
      const task = process(job).finally(() => inFlight.delete(task));
      inFlight.add(task);
    }
  }

  timer = setInterval(() => {
    void tick();
  }, config.worker.pollIntervalMs);
  void tick();

  logger.info({ msg: 'worker iniciado', concurrency: config.worker.concurrency, gateway: config.gateway.baseUrl });

  return {
    async stop(): Promise<void> {
      stopped = true;
      if (timer) clearInterval(timer);
      await Promise.allSettled([...inFlight]);
    },
  };
}
