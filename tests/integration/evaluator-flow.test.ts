import assert from 'node:assert/strict';
import test, { before, describe } from 'node:test';
import {
  buyViaPartner,
  CARD_APPROVE_FAST,
  CARD_DECLINE_SLOW,
  checkIn,
  createEvent,
  createPublishedEvent,
  dashboard,
  futureInput,
  listPartnerEvents,
  loginAs,
  ORGANIZER_A,
  ORGANIZER_B,
  partnerPurchase,
  publishEvent,
  signUpParticipant,
  ticketStatus,
  waitForTicketStatus,
  waitUntil,
  type Client,
} from '../helpers/http.ts';

/**
 * Espelha os passos 2 a 11 do Fluxo do avaliador, na mesma ordem, contra o
 * produto no ar. É o teste que pega features que funcionam sozinhas e quebram
 * quando se encontram.
 */
describe('fluxo do avaliador — passos 2 a 11', () => {
  let organizerA: Client;
  let participant: Client;
  let e1 = '';
  let codeC1 = '';
  let codeC2 = '';
  let ticketT2 = '';

  before(async () => {
    organizerA = await loginAs(ORGANIZER_A);
  });

  // Passo 2: rascunho fora da vitrine e fora da listagem da API (R02).
  test('passo 2 — E1 em rascunho não aparece na vitrine nem na API', async () => {
    e1 = await createEvent(organizerA, {
      name: 'E1 — Jazz no Porão',
      capacity: 2,
      price: '100,00',
      startsAt: futureInput(30),
    });

    const showcase = await fetch(`${process.env.BASE_URL ?? 'http://localhost:3000'}/`).then((r) => r.text());
    assert.equal(showcase.includes(e1), false, 'rascunho apareceu na vitrine');

    const events = await listPartnerEvents();
    assert.equal(events.some((event) => event.id === e1), false, 'rascunho apareceu na API');
  });

  // Passo 3: data no passado é rejeitada (R01).
  test('passo 3 — criar evento com data de ontem é rejeitado', async () => {
    const response = await organizerA.postForm('/organizer/events', {
      name: 'Evento no passado',
      startsAt: '2020-01-02T20:00',
      venue: 'Bar do Porão',
      capacity: '10',
      price: '50,00',
    });
    assert.equal(response.status, 422);
    assert.match(await response.text(), /data de in[ií]cio precisa estar no futuro/i);
  });

  // Passo 4: publicado aparece com availableSeats 2 e priceCents 10000 (R02/R05).
  test('passo 4 — E1 publicado aparece na API com availableSeats 2 e priceCents 10000', async () => {
    await publishEvent(organizerA, e1);
    const events = await listPartnerEvents();
    const found = events.find((event) => event.id === e1);
    assert.ok(found, 'E1 não apareceu na listagem da API');
    assert.equal(found.availableSeats, 2);
    assert.equal(found.priceCents, 10_000);
    assert.match(found.startsAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
  });

  // Passo 5: compra pela vitrine nasce pendente e confirma (R06/R08/R09).
  test('passo 5 — compra pela vitrine nasce pendente e vira confirmada em "Meus ingressos"', async () => {
    const email = `participante-${Date.now()}@example.com`;
    participant = await signUpParticipant({ name: 'Participante do fluxo', email });

    const purchase = await participant.postForm(`/events/${e1}/purchases`, {
      cardNumber: CARD_APPROVE_FAST,
    });
    assert.equal(purchase.status, 302);
    assert.equal(purchase.headers.get('location'), '/my-tickets?flash=purchased');

    const pendingHtml = await participant.getText('/my-tickets');
    assert.match(pendingHtml, /data-ticket-status="(pending|confirmed)"/);

    const confirmedHtml = await waitUntil(
      () => participant.getText('/my-tickets'),
      (html) => html.includes('data-ticket-status="confirmed"'),
      { timeoutMs: 5_000, label: 'ingresso da vitrine virar confirmado' },
    );

    // R09: evento, status e código aparecem em "Meus ingressos".
    assert.match(confirmedHtml, /E1 — Jazz no Porão/);
    assert.match(confirmedHtml, />confirmado</);
    const codeMatch = /data-ticket-code>([A-Z0-9]{8})</.exec(confirmedHtml);
    assert.ok(codeMatch, 'código do ingresso não apareceu em Meus ingressos');
    codeC1 = codeMatch[1] as string;
  });

  // Passo 6: compra pela API com cartão lento recusado; vaga ocupada enquanto pendente.
  test('passo 6 — compra pela API responde 202 pending e zera availableSeats', async () => {
    const bought = await buyViaPartner(e1, CARD_DECLINE_SLOW, 't2@example.com');
    ticketT2 = bought.ticketId;
    codeC2 = bought.code;
    assert.match(ticketT2, /^tkt_/);
    assert.match(codeC2, /^[A-Z0-9]{8}$/);

    const events = await listPartnerEvents();
    assert.equal(events.find((event) => event.id === e1)?.availableSeats, 0);
  });

  // Passo 7: sem vaga, API responde 409 sold_out e a vitrine diz Ingressos esgotados (R07).
  test('passo 7 — sem vaga: API responde 409 sold_out e a vitrine exibe Ingressos esgotados', async () => {
    const response = await partnerPurchase(e1, 't3@example.com', CARD_APPROVE_FAST);
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), { error: 'sold_out' });

    const showcase = await participant.getText(`/events/${e1}`);
    assert.match(showcase, /Ingressos esgotados/);
    assert.equal(/name="cardNumber"/.test(showcase), false, 'formulário de compra deveria sumir');
  });

  // Passo 8: a recusa libera a vaga (R05/R08) e uma nova compra confirma.
  test('passo 8 — recusa libera a vaga e T3 confirma', async () => {
    // The product's default gateway can take 30-40s for final 0004. The gate
    // profile is faster, but the acceptance flow must also work on the default stack.
    const status = await waitForTicketStatus(ticketT2, 'declined', 45_000);
    assert.equal(status, 'declined');

    const events = await waitUntil(
      () => listPartnerEvents(),
      (list) => list.find((event) => event.id === e1)?.availableSeats === 1,
      { timeoutMs: 5_000, label: 'availableSeats voltar para 1' },
    );
    assert.equal(events.find((event) => event.id === e1)?.availableSeats, 1);

    const t3 = await buyViaPartner(e1, CARD_APPROVE_FAST, 't3@example.com');
    assert.equal(await waitForTicketStatus(t3.ticketId, 'confirmed', 5_000), 'confirmed');
  });

  // Passo 9: lotação e preço (R03/R12).
  test('passo 9 — reduzir lotação é rejeitado, aumentar é aceito, e a receita usa o preço vigente', async () => {
    const reduce = await organizerA.postForm(`/organizer/events/${e1}`, {
      name: 'E1 — Jazz no Porão',
      startsAt: futureInput(30),
      venue: 'Bar do Porão',
      capacity: '1',
      price: '100,00',
    });
    assert.equal(reduce.status, 422);
    assert.match(await reduce.text(), /lota..o n.o pode ficar abaixo das 2 vaga/i);

    const accept = await organizerA.postForm(`/organizer/events/${e1}`, {
      name: 'E1 — Jazz no Porão',
      startsAt: futureInput(30),
      venue: 'Bar do Porão',
      capacity: '3',
      price: '150,00',
    });
    assert.equal(accept.status, 302);

    const t4 = await buyViaPartner(e1, CARD_APPROVE_FAST, 't4@example.com');
    assert.equal(await waitForTicketStatus(t4.ticketId, 'confirmed', 5_000), 'confirmed');

    const panel = await dashboard(organizerA, e1);
    assert.deepEqual(panel, {
      confirmed: '3',
      pending: '0',
      checkIns: '0',
      availableSeats: '0',
      // 100 + 100 + 150: os dois primeiros compraram antes da mudança de preço.
      revenue: 'R$ 350,00',
      refunded: '0',
    });
  });

  // Passo 10: mensagens exatas do check-in (R10) e Check-ins no painel (R12).
  test('passo 10 — check-in devolve a mensagem exata de cada situação', async () => {
    assert.equal(await checkIn(organizerA, e1, codeC1), 'Entrada liberada');
    assert.equal(await checkIn(organizerA, e1, codeC1), 'Ingresso já utilizado');
    assert.equal(await checkIn(organizerA, e1, codeC2), 'Ingresso não confirmado');
    assert.equal(await checkIn(organizerA, e1, 'ZZZZZZZZ'), 'Ingresso inválido para este evento');

    const panel = await dashboard(organizerA, e1);
    assert.equal(panel.checkIns, '1');
    assert.equal(panel.confirmed, '3', 'check-in não é status: o confirmado continua contando');
  });

  // Passo 11: isolamento entre organizadores (R13) e código de outro evento (R10).
  test('passo 11 — organizador B não vê E1 e o código do evento dele é inválido em E1', async () => {
    const organizerB = await loginAs(ORGANIZER_B);

    const list = await organizerB.getText('/organizer');
    assert.equal(list.includes(e1), false, 'a lista de B mostrou E1');

    const direct = await organizerB.get(`/organizer/events/${e1}`);
    assert.equal(direct.status, 404);
    const directHtml = await direct.text();
    assert.equal(directHtml.includes('Jazz no Porão'), false, 'o nome de E1 vazou para B');
    assert.equal(directHtml.includes('R$ 350,00'), false, 'a receita de E1 vazou para B');
    assert.equal(directHtml.includes(codeC1), false, 'o código de E1 vazou para B');

    const e2 = await createPublishedEvent(organizerB, {
      name: 'E2 — Workshop',
      capacity: 1,
      price: '20,00',
    });
    const fromApi = (await listPartnerEvents()).find((event) => event.id === e2);
    assert.ok(fromApi, 'E2 não apareceu na listagem da API');
    const c3 = await buyViaPartner(e2, CARD_APPROVE_FAST, 'c3@example.com');
    await waitForTicketStatus(c3.ticketId, 'confirmed', 5_000);

    // Participante e visitante não acessam a área de organizador.
    const asParticipant = await participant.get(`/organizer/events/${e1}`);
    assert.equal(asParticipant.status, 403);
    assert.equal((await asParticipant.text()).includes('Jazz no Porão'), false);

    const anonymous = await fetch(
      `${process.env.BASE_URL ?? 'http://localhost:3000'}/organizer/events/${e1}`,
      { redirect: 'manual' },
    );
    assert.equal(anonymous.status, 302);
    assert.match(anonymous.headers.get('location') ?? '', /^\/login/);

    // R10, situação 1: código de outro evento.
    assert.equal(await checkIn(organizerA, e1, c3.code), 'Ingresso inválido para este evento');
    assert.equal(await ticketStatus(c3.ticketId), 'confirmed', 'o check-in errado não deve mexer no ticket');
  });
});
