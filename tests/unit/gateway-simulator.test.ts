import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { decide, describeTable, pickDelayMs } from '../../src/gateway/simulator.ts';

/**
 * Este teste trava a tabela do MODO PADRÃO — o modo que o avaliador usa.
 * Se alguém encurtar as latências "para facilitar os testes", o gate quebra.
 */
describe('gateway simulado — modo padrão segue o brief', () => {
  const casos = [
    { card: '4000000000000001', result: 'approved', min: 2_000, max: 5_000 },
    { card: '4000000000000002', result: 'declined', min: 2_000, max: 5_000 },
    { card: '4000000000000003', result: 'approved', min: 30_000, max: 40_000 },
    { card: '4000000000000004', result: 'declined', min: 30_000, max: 40_000 },
    { card: '4000000000000005', result: 'declined', min: 2_000, max: 5_000 },
    { card: '4000000000009999', result: 'declined', min: 2_000, max: 5_000 },
    { card: '4000000000000000', result: 'declined', min: 2_000, max: 5_000 },
  ] as const;

  for (const caso of casos) {
    test(`final ${caso.card.slice(-4)} -> ${caso.result} em ${caso.min / 1000}-${caso.max / 1000}s`, () => {
      const decision = decide(caso.card, 'default');
      assert.equal(decision.result, caso.result);
      assert.deepEqual([...decision.delayRangeMs], [caso.min, caso.max]);
    });
  }

  test('decide pelo final do cartão, aceitando o token mascarado', () => {
    assert.equal(decide('************0001', 'default').result, 'approved');
    assert.equal(decide('0001', 'default').result, 'approved');
  });

  test('o atraso sorteado fica dentro da faixa', () => {
    for (let i = 0; i < 200; i += 1) {
      const decision = decide('4000000000000001', 'default');
      const delay = pickDelayMs(decision);
      assert.ok(delay >= 2_000 && delay <= 5_000, `atraso fora da faixa: ${delay}`);
    }
  });

  test('o perfil padrão é o default quando nada é informado', () => {
    assert.deepEqual(decide('4000000000000003'), decide('4000000000000003', 'default'));
  });
});

describe('gateway simulado — perfil de teste', () => {
  test('o perfil fast muda só a latência, nunca o resultado', () => {
    for (const card of ['0001', '0002', '0003', '0004', '9999']) {
      assert.equal(
        decide(card, 'fast').result,
        decide(card, 'default').result,
        `resultado divergente para o final ${card}`,
      );
    }
  });

  test('o perfil fast preserva a distinção entre cartão rápido e lento', () => {
    const rapido = decide('0001', 'fast').delayRangeMs;
    const lento = decide('0003', 'fast').delayRangeMs;
    assert.ok(lento[0] > rapido[1], 'cartão lento deve continuar mais lento que o rápido');
    assert.ok(lento[1] < 30_000, 'no perfil de teste o cartão lento não deve levar 30s');
  });

  test('describeTable cobre os quatro finais e o fallback', () => {
    const rows = describeTable('default');
    assert.deepEqual(
      rows.map((row) => row.last4),
      ['0001', '0002', '0003', '0004', 'other'],
    );
  });
});
