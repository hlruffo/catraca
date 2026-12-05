import assert from 'node:assert/strict';
import test, { before, describe } from 'node:test';
import {
  buyViaPartner,
  CARD_APPROVE_FAST,
  cancelEvent,
  createEvent,
  createPublishedEvent,
  loginAs,
  ORGANIZER_A,
  partnerPurchase,
  partnerRequest,
  partnerTicket,
  publishEvent,
  waitForTicketStatus,
  type Client,
} from '../helpers/http.ts';

const ROUTES = [
  { method: 'GET', path: '/api/partner/events' },
  { method: 'POST', path: '/api/partner/events/evt_qualquer/purchases' },
  { method: 'GET', path: '/api/partner/tickets/tkt_qualquer' },
] as const;

describe('API de parceiros — autenticação por chave', () => {
  for (const route of ROUTES) {
    test(`${route.method} ${route.path} sem o cabeçalho responde 401 unauthorized`, async () => {
      const response = await partnerRequest(route.path, {
        method: route.method,
        key: null,
        ...(route.method === 'POST'
          ? {
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ buyerEmail: 'a@example.com', cardNumber: CARD_APPROVE_FAST }),
            }
          : {}),
      });
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { error: 'unauthorized' });
    });

    test(`${route.method} ${route.path} com chave errada responde 401 unauthorized`, async () => {
      const response = await partnerRequest(route.path, {
        method: route.method,
        key: 'chave-errada',
        ...(route.method === 'POST'
          ? {
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ buyerEmail: 'a@example.com', cardNumber: CARD_APPROVE_FAST }),
            }
          : {}),
      });
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { error: 'unauthorized' });
    });
  }

  test('chave vazia também é 401', async () => {
    const response = await partnerRequest('/api/partner/events', { key: '' });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'unauthorized' });
  });

  test('a chave vem antes de qualquer validação de corpo', async () => {
    const response = await partnerRequest('/api/partner/events/evt_x/purchases', {
      method: 'POST',
      key: null,
      headers: { 'content-type': 'application/json' },
      body: '{ isso nao e json',
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: 'unauthorized' });
  });
});

describe('API de parceiros — contrato das três rotas', () => {
  let organizer: Client;
  let publishedId = '';

  before(async () => {
    organizer = await loginAs(ORGANIZER_A);
    publishedId = await createPublishedEvent(organizer, {
      name: 'Contrato — publicado',
      capacity: 4,
      price: '100,00',
    });
  });

  test('GET /api/partner/events devolve exatamente os cinco campos', async () => {
    const response = await partnerRequest('/api/partner/events');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type') ?? '', /application\/json/);
    const body = (await response.json()) as Array<Record<string, unknown>>;
    assert.ok(Array.isArray(body));
    const event = body.find((item) => item.id === publishedId);
    assert.ok(event, 'evento publicado não apareceu');
    assert.deepEqual(Object.keys(event).sort(), [
      'availableSeats',
      'id',
      'name',
      'priceCents',
      'startsAt',
    ]);
    assert.equal(typeof event.id, 'string');
    assert.equal(typeof event.name, 'string');
    assert.equal(typeof event.priceCents, 'number');
    assert.equal(typeof event.availableSeats, 'number');
    assert.match(event.startsAt as string, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
  });

  test('POST .../purchases devolve 202 com ticketId, code e status pending', async () => {
    const response = await partnerPurchase(publishedId, 'contrato@example.com', CARD_APPROVE_FAST);
    assert.equal(response.status, 202);
    const body = (await response.json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(body).sort(), ['code', 'status', 'ticketId']);
    assert.equal(body.status, 'pending');
    assert.match(body.ticketId as string, /^tkt_/);
    assert.match(body.code as string, /^[A-Z0-9]{8}$/);
  });

  test('GET .../tickets/{id} devolve exatamente os cinco campos', async () => {
    const bought = await buyViaPartner(publishedId, CARD_APPROVE_FAST, 'consulta@example.com');
    await waitForTicketStatus(bought.ticketId, 'confirmed', 5_000);

    const response = await partnerTicket(bought.ticketId);
    assert.equal(response.status, 200);
    const body = (await response.json()) as Record<string, unknown>;
    assert.deepEqual(Object.keys(body).sort(), [
      'checkedIn',
      'code',
      'eventId',
      'status',
      'ticketId',
    ]);
    assert.equal(body.ticketId, bought.ticketId);
    assert.equal(body.code, bought.code);
    assert.equal(body.eventId, publishedId);
    assert.equal(body.status, 'confirmed');
    assert.equal(body.checkedIn, false);
  });

  test('ticket inexistente responde 404 ticket_not_found', async () => {
    const response = await partnerTicket('tkt_naoexiste0000');
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'ticket_not_found' });
  });
});

describe('API de parceiros — ordem dos erros da compra', () => {
  let organizer: Client;
  let publishedId = '';
  let draftId = '';
  let cancelledId = '';

  before(async () => {
    organizer = await loginAs(ORGANIZER_A);
    publishedId = await createPublishedEvent(organizer, {
      name: 'Erros — publicado',
      capacity: 1,
      price: '10,00',
    });
    draftId = await createEvent(organizer, { name: 'Erros — rascunho', capacity: 5, price: '10,00' });
    cancelledId = await createPublishedEvent(organizer, {
      name: 'Erros — cancelado',
      capacity: 5,
      price: '10,00',
    });
    await cancelEvent(organizer, cancelledId);
  });

  const invalidBodies: Array<[string, unknown]> = [
    ['cartão com 3 dígitos', { buyerEmail: 'a@example.com', cardNumber: '123' }],
    ['cartão com 15 dígitos', { buyerEmail: 'a@example.com', cardNumber: '400000000000000' }],
    ['cartão com 17 dígitos', { buyerEmail: 'a@example.com', cardNumber: '40000000000000012' }],
    ['cartão não numérico', { buyerEmail: 'a@example.com', cardNumber: '4000-0000-0000-0001' }],
    ['e-mail mal formado', { buyerEmail: 'nao-e-email', cardNumber: CARD_APPROVE_FAST }],
    ['buyerEmail ausente', { cardNumber: CARD_APPROVE_FAST }],
    ['cardNumber ausente', { buyerEmail: 'a@example.com' }],
    ['corpo vazio', {}],
    ['corpo não objeto', 'texto solto'],
  ];

  for (const [label, body] of invalidBodies) {
    test(`422 invalid_request — ${label}`, async () => {
      const response = await partnerRequest(`/api/partner/events/${publishedId}/purchases`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 422);
      assert.deepEqual(await response.json(), { error: 'invalid_request' });
    });
  }

  test('422 invalid_request — JSON malformado', async () => {
    const response = await partnerRequest(`/api/partner/events/${publishedId}/purchases`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"buyerEmail": ',
    });
    assert.equal(response.status, 422);
    assert.deepEqual(await response.json(), { error: 'invalid_request' });
  });

  test('corpo inválido é verificado ANTES da disponibilidade do evento', async () => {
    const response = await partnerRequest('/api/partner/events/evt_naoexiste/purchases', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ buyerEmail: 'a@example.com', cardNumber: '123' }),
    });
    assert.equal(response.status, 422, 'corpo inválido deveria vir antes de event_not_available');
    assert.deepEqual(await response.json(), { error: 'invalid_request' });
  });

  for (const [label, getId] of [
    ['evento inexistente', () => 'evt_naoexiste'],
    ['evento em rascunho', () => draftId],
    ['evento cancelado', () => cancelledId],
  ] as Array<[string, () => string]>) {
    test(`404 event_not_available — ${label}`, async () => {
      const response = await partnerPurchase(getId(), 'a@example.com', CARD_APPROVE_FAST);
      assert.equal(response.status, 404);
      assert.deepEqual(await response.json(), { error: 'event_not_available' });
    });
  }

  test('409 sold_out vem depois de corpo válido e evento disponível', async () => {
    await buyViaPartner(publishedId, CARD_APPROVE_FAST, 'ocupa@example.com');
    const soldOut = await partnerPurchase(publishedId, 'tarde@example.com', CARD_APPROVE_FAST);
    assert.equal(soldOut.status, 409);
    assert.deepEqual(await soldOut.json(), { error: 'sold_out' });

    // Mesmo sem vaga, corpo inválido continua respondendo 422 primeiro.
    const invalid = await partnerRequest(`/api/partner/events/${publishedId}/purchases`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ buyerEmail: 'tarde@example.com', cardNumber: '123' }),
    });
    assert.equal(invalid.status, 422);
  });

  test('rascunho e cancelado não aparecem na listagem', async () => {
    const response = await partnerRequest('/api/partner/events');
    const body = (await response.json()) as Array<{ id: string }>;
    assert.equal(body.some((event) => event.id === draftId), false);
    assert.equal(body.some((event) => event.id === cancelledId), false);
  });

  test('publicar um rascunho o faz aparecer na listagem', async () => {
    const id = await createEvent(organizer, { name: 'Vai publicar', capacity: 2, price: '15,00' });
    let list = (await (await partnerRequest('/api/partner/events')).json()) as Array<{ id: string }>;
    assert.equal(list.some((event) => event.id === id), false);

    await publishEvent(organizer, id);
    list = (await (await partnerRequest('/api/partner/events')).json()) as Array<{ id: string }>;
    assert.equal(list.some((event) => event.id === id), true);
  });
});
