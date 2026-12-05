import assert from 'node:assert/strict';
import test, { before, describe } from 'node:test';
import {
  BASE_URL,
  buyViaPartner,
  cancelEvent,
  CARD_APPROVE_FAST,
  CARD_APPROVE_SLOW,
  checkIn,
  createPublishedEvent,
  dashboard,
  futureInput,
  listPartnerEvents,
  loginAs,
  ORGANIZER_A,
  partnerPurchase,
  sleep,
  ticketStatus,
  waitForTicketStatus,
  waitUntil,
  type Client,
} from '../helpers/http.ts';

/**
 * Espelha os passos 12 a 14 do Fluxo do avaliador: cancelamento com um ingresso
 * confirmado e um pendente de cartão lento, e a resposta do gateway que chega
 * depois do cancelamento (R11).
 */
describe('fluxo do avaliador — passos 12 a 14 (cancelamento)', () => {
  let organizerA: Client;
  let e3 = '';
  let t5 = '';
  let t6 = '';
  let codeC6 = '';

  before(async () => {
    organizerA = await loginAs(ORGANIZER_A);
  });

  test('passo 12 — cancela E3 com T5 pendente (cartão lento) e T6 confirmado', async () => {
    e3 = await createPublishedEvent(organizerA, {
      name: 'E3 — Meetup',
      capacity: 5,
      price: '50,00',
      startsAt: futureInput(25),
    });

    const slow = await buyViaPartner(e3, CARD_APPROVE_SLOW, 't5@example.com');
    t5 = slow.ticketId;

    const fast = await buyViaPartner(e3, CARD_APPROVE_FAST, 't6@example.com');
    t6 = fast.ticketId;
    codeC6 = fast.code;

    assert.equal(await waitForTicketStatus(t6, 'confirmed', 5_000), 'confirmed');
    // T5 ainda está pendente: o cartão lento não respondeu.
    assert.equal(await ticketStatus(t5), 'pending');

    const cancel = await cancelEvent(organizerA, e3);
    assert.equal(cancel.status, 302);
    assert.match(cancel.headers.get('location') ?? '', /flash=cancelled/);
  });

  test('passo 13 — E3 sai da vitrine e da API, recusa compras e não pode ser editado', async () => {
    const showcase = await fetch(`${BASE_URL}/`).then((response) => response.text());
    assert.equal(showcase.includes(e3), false, 'evento cancelado continuou na vitrine');

    const events = await listPartnerEvents();
    assert.equal(events.some((event) => event.id === e3), false, 'evento cancelado continuou na API');

    const purchase = await partnerPurchase(e3, 'depois@example.com', CARD_APPROVE_FAST);
    assert.equal(purchase.status, 404);
    assert.deepEqual(await purchase.json(), { error: 'event_not_available' });

    // R11: em até 10 segundos, confirmados -> estornados e pendentes -> cancelados.
    assert.equal(await waitForTicketStatus(t6, 'refunded', 10_000), 'refunded');
    assert.equal(await waitForTicketStatus(t5, 'cancelled', 10_000), 'cancelled');

    const edit = await organizerA.postForm(`/organizer/events/${e3}`, {
      name: 'E3 — editado',
      startsAt: futureInput(26),
      venue: 'Outro lugar',
      capacity: '9',
      price: '80,00',
    });
    assert.equal(edit.status, 302);
    assert.match(edit.headers.get('location') ?? '', /flash=event_cancelled/);

    const page = await organizerA.getText(`/organizer/events/${e3}`);
    assert.match(page, /data-operations-locked/);
    assert.equal(page.includes('E3 — editado'), false, 'a edição foi aplicada em evento cancelado');

    // Republicar também é proibido.
    const republish = await organizerA.postForm(`/organizer/events/${e3}/publish`, {});
    assert.match(republish.headers.get('location') ?? '', /flash=event_cancelled/);
  });

  test('passo 14 — resposta tardia do gateway não muda status, e o painel reflete o estorno', async () => {
    // O cartão lento responde depois do cancelamento: aqui esperamos essa resposta chegar.
    await sleep(4_000);
    await waitUntil(
      async () => ({ t5: await ticketStatus(t5), t6: await ticketStatus(t6) }),
      () => true,
      { timeoutMs: 1_000 },
    );
    assert.equal(await ticketStatus(t5), 'cancelled', 'resposta tardia alterou um ingresso cancelado');
    assert.equal(await ticketStatus(t6), 'refunded', 'resposta tardia alterou um ingresso estornado');

    // R10, situação 2: em evento cancelado a mensagem é "Evento cancelado".
    assert.equal(await checkIn(organizerA, e3, codeC6), 'Evento cancelado');

    const panel = await dashboard(organizerA, e3);
    assert.deepEqual(panel, {
      confirmed: '0',
      pending: '0',
      checkIns: '0',
      availableSeats: '0',
      revenue: 'R$ 0,00',
      refunded: '1',
    });
  });

  test('cancelamento é irreversível: um segundo cancelamento não é aceito', async () => {
    const again = await cancelEvent(organizerA, e3);
    assert.match(again.headers.get('location') ?? '', /flash=event_cancelled/);
    const page = await organizerA.getText(`/organizer/events/${e3}`);
    assert.match(page, /data-event-status="cancelled"/);
  });
});

describe('R11 — pendente de cartão rápido também é cancelado', () => {
  test('cancelar durante um pendente curto mantém o ingresso cancelado', async () => {
    const organizer = await loginAs(ORGANIZER_A);
    const eventId = await createPublishedEvent(organizer, {
      name: 'Cancelamento com pendente curto',
      capacity: 3,
      price: '30,00',
    });

    const slow = await buyViaPartner(eventId, CARD_APPROVE_SLOW, 'pendente@example.com');
    const cancel = await cancelEvent(organizer, eventId);
    assert.equal(cancel.status, 302);

    assert.equal(await waitForTicketStatus(slow.ticketId, 'cancelled', 10_000), 'cancelled');
    await sleep(4_000);
    assert.equal(await ticketStatus(slow.ticketId), 'cancelled');

    const panel = await dashboard(organizer, eventId);
    assert.equal(panel.pending, '0');
    assert.equal(panel.confirmed, '0');
    assert.equal(panel.availableSeats, '0', 'evento cancelado tem zero vagas disponíveis (R05)');
  });
});
