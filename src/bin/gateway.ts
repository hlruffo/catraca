import { config } from '../config.ts';
import { buildGatewayServer } from '../gateway/server.ts';

const app = buildGatewayServer();
await app.listen({ port: config.gateway.port, host: config.httpHost });
app.log.info({ msg: 'gateway simulado no ar', latencyProfile: config.gateway.latencyProfile });

async function shutdown(signal: string): Promise<void> {
  app.log.info({ msg: 'encerrando gateway', signal });
  await app.close();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
