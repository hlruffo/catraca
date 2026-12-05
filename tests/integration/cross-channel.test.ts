import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  BASE_URL,
  buyViaPartner,
  CARD_APPROVE_FAST,
  CARD_DECLINE_FAST,
  CARD_OTHER,
  checkIn,
  createPublishedEvent,
  dashboard,
  listPartnerEvents,
  loginAs,
  ORGANIZER_A,
  partnerTicket,
  signUpParticipant,
  waitForTicketStatus,
  waitUntil,
} from '../helpers/http.ts';

/**
 * Critérios cross-feature: a compra pela API precisa valer para lotação, painel,
 * check-in e cancelamento exatamente como a da vitrine.
 */
describe('cross-channel — API e vitrine compartilham lotação, painel e check-in', () => {
  test('ingressos dos dois canais somam na mesma lotação e no mesmo painel', async () => {
    const organizer = await loginAs(ORGANIZER_A);
    const eventId = await createPublishedEvent(organizer, {
      name: 'Cross-channel',
      capacity: 3,
      price: '40,00',
    });

    const participant = await signUpParticipant({
      name: 'Cross participante',
      email: `cross-${Date.now()}@example.com`,
    });
    const purchase = await participant.postForm(`/events/${eventId}/purchases`, {
      cardNumber: CARD_APPROVE_FAST,
    });
    assert.equal(purchase.status, 302);

    const viaApi = await buyViaPartner(eventId, CARD_APPROVE_FAST, 'cross-api@example.com');
    await waitForTicketStatus(viaApi.ticketId, 'confirmed', 5_000);

    const seats = await waitUntil(
      () => listPartnerEvents(),
      (list) => list.find((event) => event.id === eventId)?.availableSeats === 1,
      { timeoutMs: 6_000, label: 'availableSeats refletir as duas compras' },
    );
    assert.equal(seats.find((event) => event.id === eventId)?.availableSeats, 1);

    const panel = await waitUntil(
      () => dashboard(organizer, eventId),
      (value) => value.confirmed === '2',
      { timeoutMs: 6_000, label: 'painel contar as duas compras' },
    );
    assert.equal(panel.confirmed, '2');
    assert.equal(panel.pending, '0');
    assert.equal(panel.availableSeats, '1');
    assert.equal(panel.revenue, 'R$ 80,00');

    // Check-in de um ingresso vendido pela API funciona igual ao da vitrine.
    assert.equal(await checkIn(organizer, eventId, viaApi.code), 'Entrada liberada');
    const afterCheckIn = await dashboard(organizer, eventId);
    assert.equal(afterCheckIn.checkIns, '1');
    assert.equal(afterCheckIn.confirmed, '2');

    // A consulta da API expõe checkedIn, que não é status.
    const response = await partnerTicket(viaApi.ticketId);
    const body = (await response.json()) as { status: string; checkedIn: boolean };
    assert.equal(body.status, 'confirmed');
    assert.equal(body.checkedIn, true);
  });

  test('ingresso da vitrine é consultável pela API de parceiros', async () => {
    const organizer = await loginAs(ORGANIZER_A);
    const eventId = await createPublishedEvent(organizer, {
      name: 'Consulta cruzada',
      capacity: 2,
      price: '25,00',
    });

    const participant = await signUpParticipant({
      name: 'Consulta cruzada',
      email: `consulta-${Date.now()}@example.com`,
    });
    await participant.postForm(`/events/${eventId}/purchases`, { cardNumber: CARD_APPROVE_FAST });

    const html = await waitUntil(
      () => participant.getText('/my-tickets'),
      (value) => value.includes('data-ticket-status="confirmed"'),
      { timeoutMs: 5_000, label: 'ingresso da vitrine confirmar' },
    );
    const ticketId = /data-ticket-id="(tkt_[a-z0-9]+)"/.exec(html)?.[1];
    assert.ok(ticketId, 'id do ingresso não encontrado em Meus ingressos');

    const response = await partnerTicket(ticketId);
    assert.equal(response.status, 200);
    const body = (await response.json()) as { eventId: string; status: string };
    assert.equal(body.eventId, eventId);
    assert.equal(body.status, 'confirmed');
  });

  test('recusa libera a vaga nos dois canais (R08)', async () => {
    const organizer = await loginAs(ORGANIZER_A);
    const eventId = await createPublishedEvent(organizer, {
      name: 'Recusa libera vaga',
      capacity: 1,
      price: '10,00',
    });

    const declined = await buyViaPartner(eventId, CARD_DECLINE_FAST, 'recusa@example.com');
    assert.equal(await waitForTicketStatus(declined.ticketId, 'declined', 6_000), 'declined');

    const seats = await waitUntil(
      () => listPartnerEvents(),
      (list) => list.find((event) => event.id === eventId)?.availableSeats === 1,
      { timeoutMs: 6_000, label: 'vaga voltar após a recusa' },
    );
    assert.equal(seats.find((event) => event.id === eventId)?.availableSeats, 1);

    const approved = await buyViaPartner(eventId, CARD_APPROVE_FAST, 'depois@example.com');
    assert.equal(await waitForTicketStatus(approved.ticketId, 'confirmed', 5_000), 'confirmed');

    const panel = await dashboard(organizer, eventId);
    assert.equal(panel.confirmed, '1');
    assert.equal(panel.availableSeats, '0');
    assert.equal(panel.revenue, 'R$ 10,00', 'ingresso recusado não entra na receita');
  });

  test('cartão de final não listado é recusado (regra do gateway)', async () => {
    const organizer = await loginAs(ORGANIZER_A);
    const eventId = await createPublishedEvent(organizer, {
      name: 'Final não listado',
      capacity: 2,
      price: '10,00',
    });
    const bought = await buyViaPartner(eventId, CARD_OTHER, 'outro@example.com');
    assert.equal(await waitForTicketStatus(bought.ticketId, 'declined', 6_000), 'declined');
  });

  test('vitrine rejeita cartão fora de 16 dígitos antes de criar o ingresso', async () => {
    const organizer = await loginAs(ORGANIZER_A);
    const eventId = await createPublishedEvent(organizer, {
      name: 'Cartão inválido na vitrine',
      capacity: 2,
      price: '10,00',
    });
    const participant = await signUpParticipant({
      name: 'Cartão inválido',
      email: `cartao-${Date.now()}@example.com`,
    });

    const response = await participant.postForm(`/events/${eventId}/purchases`, { cardNumber: '123' });
    assert.equal(response.status, 302);
    assert.match(response.headers.get('location') ?? '', /flash=invalid_card/);

    const panel = await dashboard(organizer, eventId);
    assert.equal(panel.pending, '0', 'nenhum ingresso deveria ter sido criado');
    assert.equal(panel.confirmed, '0');
  });

  test('visitante vê a vitrine sem formulário de compra', async () => {
    const organizer = await loginAs(ORGANIZER_A);
    const eventId = await createPublishedEvent(organizer, {
      name: 'Visitante só olha',
      capacity: 2,
      price: '10,00',
    });

    const html = await fetch(`${BASE_URL}/events/${eventId}`).then((response) => response.text());
    assert.match(html, /Visitante só olha/);
    assert.equal(/name="cardNumber"/.test(html), false);
    assert.match(html, /Entre<\/a>|crie sua conta/);
  });

  test('participante não logado é levado ao login ao tentar comprar', async () => {
    const organizer = await loginAs(ORGANIZER_A);
    const eventId = await createPublishedEvent(organizer, {
      name: 'Compra exige login',
      capacity: 2,
      price: '10,00',
    });

    const response = await fetch(`${BASE_URL}/events/${eventId}/purchases`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ cardNumber: CARD_APPROVE_FAST }).toString(),
      redirect: 'manual',
    });
    assert.equal(response.status, 302);
    assert.match(response.headers.get('location') ?? '', /^\/login/);

    const panel = await dashboard(organizer, eventId);
    assert.equal(panel.pending, '0', 'visitante não deveria criar ingresso');
  });
});
