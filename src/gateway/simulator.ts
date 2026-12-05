import { randomInt } from 'node:crypto';
import type { LatencyProfile } from '../config.ts';

export type GatewayResult = 'approved' | 'declined';

export type GatewayDecision = {
  result: GatewayResult;
  /** Faixa de latencia em milissegundos, inclusiva nas duas pontas. */
  delayRangeMs: readonly [number, number];
};

type Table = {
  byLast4: Readonly<Record<string, GatewayDecision>>;
  /** Qualquer outro final. */
  fallback: GatewayDecision;
};

/**
 * MODO PADRAO — exatamente a tabela do brief, e o que o avaliador usa:
 *   final 0001 -> aprovado,  2 a  5 s
 *   final 0002 -> recusado,  2 a  5 s
 *   final 0003 -> aprovado, 30 a 40 s
 *   final 0004 -> recusado, 30 a 40 s
 *   qualquer outro final -> recusado, 2 a 5 s
 */
const DEFAULT_TABLE: Table = {
  byLast4: {
    '0001': { result: 'approved', delayRangeMs: [2_000, 5_000] },
    '0002': { result: 'declined', delayRangeMs: [2_000, 5_000] },
    '0003': { result: 'approved', delayRangeMs: [30_000, 40_000] },
    '0004': { result: 'declined', delayRangeMs: [30_000, 40_000] },
  },
  fallback: { result: 'declined', delayRangeMs: [2_000, 5_000] },
};

/**
 * MODO DE TESTE — usado somente por scripts/gates.sh, nunca pelo compose padrao.
 * Os RESULTADOS sao identicos aos do modo padrao; so as latencias encurtam, e a
 * distincao "cartao rapido x cartao lento" e preservada, porque os testes de
 * cancelamento dependem de uma resposta que chega depois.
 */
const FAST_TABLE: Table = {
  byLast4: {
    '0001': { result: 'approved', delayRangeMs: [20, 60] },
    '0002': { result: 'declined', delayRangeMs: [20, 60] },
    '0003': { result: 'approved', delayRangeMs: [2_500, 3_200] },
    '0004': { result: 'declined', delayRangeMs: [2_500, 3_200] },
  },
  fallback: { result: 'declined', delayRangeMs: [20, 60] },
};

const TABLES: Record<LatencyProfile, Table> = { default: DEFAULT_TABLE, fast: FAST_TABLE };

/**
 * Decide resultado e faixa de latencia a partir do final do cartao.
 * Aceita o PAN completo ou o token mascarado: so os 4 ultimos digitos importam.
 */
export function decide(cardReference: string, profile: LatencyProfile = 'default'): GatewayDecision {
  const table = TABLES[profile] ?? DEFAULT_TABLE;
  const last4 = cardReference.trim().slice(-4);
  return table.byLast4[last4] ?? table.fallback;
}

export function pickDelayMs(decision: GatewayDecision): number {
  const [min, max] = decision.delayRangeMs;
  if (max <= min) return min;
  return min + randomInt(max - min + 1);
}

/** Exposto em `GET /config` do gateway; usado nos testes e na inspecao manual. */
export function describeTable(profile: LatencyProfile): Array<{
  last4: string;
  result: GatewayResult;
  minMs: number;
  maxMs: number;
}> {
  const table = TABLES[profile] ?? DEFAULT_TABLE;
  const rows = Object.entries(table.byLast4).map(([last4, decision]) => ({
    last4,
    result: decision.result,
    minMs: decision.delayRangeMs[0],
    maxMs: decision.delayRangeMs[1],
  }));
  rows.push({
    last4: 'other',
    result: table.fallback.result,
    minMs: table.fallback.delayRangeMs[0],
    maxMs: table.fallback.delayRangeMs[1],
  });
  return rows;
}
