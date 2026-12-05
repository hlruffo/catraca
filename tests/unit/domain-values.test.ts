import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import { cardLast4, isValidCardNumber, isValidEmail, maskCardNumber } from '../../src/domain/cards.ts';
import { formatBrl, parsePriceToCents } from '../../src/domain/money.ts';
import { fromLocalInput, toOffsetIso, toLocalInputValue } from '../../src/domain/datetime.ts';
import { newTicketCode, normalizeTicketCode } from '../../src/domain/ids.ts';

describe('cartão — 16 dígitos ou a compra é rejeitada antes de criar o ingresso', () => {
  test('aceita exatamente 16 dígitos', () => {
    assert.equal(isValidCardNumber('4000000000000001'), true);
  });

  test('rejeita tamanhos diferentes, letras e vazio', () => {
    for (const value of ['123', '', '400000000000000', '40000000000000012', '4000-0000-0000-0001', 'abcdefghijklmnop']) {
      assert.equal(isValidCardNumber(value), false, `"${value}" deveria ser rejeitado`);
    }
  });

  test('rejeita tipos não string', () => {
    for (const value of [undefined, null, 4000000000000001, {}, []]) {
      assert.equal(isValidCardNumber(value), false);
    }
  });

  test('o PAN nunca é persistido: só o token mascarado', () => {
    const token = maskCardNumber('4000000000000001');
    assert.equal(token, '************0001');
    assert.equal(token.includes('4000'), false);
    assert.equal(cardLast4(token), '0001');
  });
});

describe('e-mail — corpo inválido na API responde 422', () => {
  test('aceita endereços comuns', () => {
    for (const value of ['ana@example.com', 'a.b+c@sub.example.co']) {
      assert.equal(isValidEmail(value), true, value);
    }
  });

  test('rejeita endereços mal formados', () => {
    for (const value of ['', 'ana', 'ana@', '@example.com', 'ana@example', 'a b@example.com', 'a@@b.com']) {
      assert.equal(isValidEmail(value), false, `"${value}" deveria ser rejeitado`);
    }
  });
});

describe('dinheiro', () => {
  test('formata centavos em reais', () => {
    assert.equal(formatBrl(0), 'R$ 0,00');
    assert.equal(formatBrl(10_000), 'R$ 100,00');
    assert.equal(formatBrl(35_000), 'R$ 350,00');
    assert.equal(formatBrl(15_000), 'R$ 150,00');
    assert.equal(formatBrl(5), 'R$ 0,05');
  });

  test('lê preço digitado em pt-BR e en-US', () => {
    assert.equal(parsePriceToCents('100'), 10_000);
    assert.equal(parsePriceToCents('100,00'), 10_000);
    assert.equal(parsePriceToCents('100.50'), 10_050);
    assert.equal(parsePriceToCents('1.234,56'), 123_456);
    assert.equal(parsePriceToCents('R$ 20'), 2_000);
  });

  test('rejeita preço zero, negativo ou inválido (R01)', () => {
    for (const value of ['0', '0,00', '-10', '', 'abc', '10,999']) {
      assert.equal(parsePriceToCents(value), null, `"${value}" deveria ser rejeitado`);
    }
  });
});

describe('datas', () => {
  const TZ = 'America/Sao_Paulo';

  test('formata com offset, no formato do contrato da API', () => {
    const iso = toOffsetIso(new Date('2026-12-06T00:00:00Z'), TZ);
    assert.equal(iso, '2026-12-05T21:00:00-03:00');
  });

  test('interpreta a hora de parede do fuso da aplicação', () => {
    const instant = fromLocalInput('2026-12-05T21:00', TZ);
    assert.ok(instant);
    assert.equal(instant?.toISOString(), '2026-12-06T00:00:00.000Z');
  });

  test('ida e volta é estável', () => {
    const value = '2027-03-14T19:30';
    const instant = fromLocalInput(value, TZ);
    assert.ok(instant);
    assert.equal(toLocalInputValue(instant as Date, TZ), value);
  });

  test('rejeita formato desconhecido e data impossível', () => {
    assert.equal(fromLocalInput('05/12/2026 21:00', TZ), null);
    assert.equal(fromLocalInput('', TZ), null);
    assert.equal(fromLocalInput('2026-02-31T10:00', TZ), null);
  });

  test('UTC também funciona', () => {
    assert.equal(toOffsetIso(new Date('2026-12-05T21:00:00Z'), 'UTC'), '2026-12-05T21:00:00+00:00');
  });
});

describe('R09 — código do ingresso', () => {
  test('tem 8 caracteres de um alfabeto sem 0/O/1/I', () => {
    for (let i = 0; i < 500; i += 1) {
      const code = newTicketCode();
      assert.match(code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    }
  });

  test('a geração não repete em um lote grande', () => {
    const codes = new Set(Array.from({ length: 5_000 }, () => newTicketCode()));
    assert.equal(codes.size, 5_000);
  });

  test('normaliza o código digitado no check-in', () => {
    assert.equal(normalizeTicketCode('  k7q2m9xa '), 'K7Q2M9XA');
  });
});
