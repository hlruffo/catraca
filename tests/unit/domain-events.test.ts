import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { capacityChangeIsAllowed, isOnSale, validateEventInput } from '../../src/domain/events.ts';

const NOW = new Date('2026-06-01T12:00:00Z');
const FUTURE = new Date('2026-07-01T00:00:00Z');

function base() {
  return { name: 'Jazz no Porão', startsAt: FUTURE, venue: 'Bar do Porão', capacity: 2, priceCents: 10_000 };
}

describe('R01 — campos obrigatórios do evento', () => {
  test('aceita um evento completo com data futura', () => {
    const result = validateEventInput(base(), NOW);
    assert.equal(result.ok, true);
  });

  test('rejeita data de início no passado', () => {
    const result = validateEventInput({ ...base(), startsAt: new Date('2026-05-31T00:00:00Z') }, NOW);
    assert.equal(result.ok, false);
    assert.ok(result.ok === false && result.errors.startsAt);
  });

  test('rejeita data de início igual ao agora', () => {
    const result = validateEventInput({ ...base(), startsAt: NOW }, NOW);
    assert.equal(result.ok, false);
  });

  test('rejeita data ausente ou não reconhecida', () => {
    const result = validateEventInput({ ...base(), startsAt: null }, NOW);
    assert.equal(result.ok, false);
    assert.ok(result.ok === false && result.errors.startsAt);
  });

  test('rejeita lotação menor que 1 e não inteira', () => {
    for (const capacity of [0, -3]) {
      const result = validateEventInput({ ...base(), capacity }, NOW);
      assert.equal(result.ok, false, `lotação ${capacity} deveria ser rejeitada`);
    }
    const fractional = validateEventInput({ ...base(), capacity: 2.5 }, NOW);
    assert.equal(fractional.ok, false);
  });

  test('aceita lotação 1 (mínimo)', () => {
    assert.equal(validateEventInput({ ...base(), capacity: 1 }, NOW).ok, true);
  });

  test('rejeita preço zero ou negativo', () => {
    for (const priceCents of [0, -100]) {
      assert.equal(validateEventInput({ ...base(), priceCents }, NOW).ok, false);
    }
  });

  test('rejeita nome e local vazios', () => {
    assert.equal(validateEventInput({ ...base(), name: '   ' }, NOW).ok, false);
    assert.equal(validateEventInput({ ...base(), venue: '' }, NOW).ok, false);
  });

  test('normaliza espaços em nome e local', () => {
    const result = validateEventInput({ ...base(), name: '  Jazz  ', venue: '  Bar  ' }, NOW);
    assert.equal(result.ok, true);
    assert.equal(result.ok && result.value.name, 'Jazz');
    assert.equal(result.ok && result.value.venue, 'Bar');
  });
});

describe('R02 — só evento publicado e não cancelado vende', () => {
  test('rascunho e cancelado não estão à venda', () => {
    assert.equal(isOnSale({ status: 'draft' }), false);
    assert.equal(isOnSale({ status: 'cancelled' }), false);
    assert.equal(isOnSale({ status: 'published' }), true);
  });
});

describe('R03 — lotação nunca abaixo das vagas ocupadas', () => {
  test('reduzir abaixo das vagas ocupadas é proibido', () => {
    assert.equal(capacityChangeIsAllowed(1, 2), false);
  });

  test('igualar às vagas ocupadas é permitido', () => {
    assert.equal(capacityChangeIsAllowed(2, 2), true);
  });

  test('aumentar é permitido', () => {
    assert.equal(capacityChangeIsAllowed(5, 2), true);
  });
});
