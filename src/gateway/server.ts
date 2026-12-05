import Fastify from 'fastify';
import { config } from '../config.ts';
import { decide, describeTable, pickDelayMs } from './simulator.ts';

/**
 * Gateway de pagamento SIMULADO. Servico separado, exatamente como um gateway
 * externo: a resposta demora, e quem chama precisa esperar. Nao existe nenhuma
 * chave real; o resultado vem da tabela do brief.
 */
export function buildGatewayServer() {
  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'info' } });

  app.get('/health', async () => ({ status: 'ok', service: 'gateway' }));

  app.get('/config', async () => ({
    latencyProfile: config.gateway.latencyProfile,
    table: describeTable(config.gateway.latencyProfile),
  }));

  app.post<{ Body: { cardToken?: unknown } }>('/authorize', async (request, reply) => {
    const cardToken = request.body?.cardToken;
    if (typeof cardToken !== 'string' || cardToken.trim() === '') {
      return reply.code(400).send({ error: 'invalid_request' });
    }

    const decision = decide(cardToken, config.gateway.latencyProfile);
    const delayMs = pickDelayMs(decision);
    await new Promise((resolve) => setTimeout(resolve, delayMs));

    return reply.code(200).send({
      result: decision.result,
      delayMs,
      // Eco apenas dos 4 ultimos digitos; o PAN completo nunca trafega aqui.
      last4: cardToken.slice(-4),
    });
  });

  return app;
}
