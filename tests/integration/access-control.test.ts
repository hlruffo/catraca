import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  BASE_URL,
  buyViaPartner,
  CARD_APPROVE_FAST,
  Client,
  createPublishedEvent,
  loginAs,
  ORGANIZER_A,
  ORGANIZER_B,
  PARTICIPANT,
  signUpParticipant,
  waitForTicketStatus,
} from '../helpers/http.ts';

/** R13 — cada organizador só vê e opera os próprios eventos. */
describe('R13 — isolamento entre organizadores', () => {
  test('B não vê, não lê e não opera o evento de A', async () => {
    const a = await loginAs(ORGANIZER_A);
    const b = await loginAs(ORGANIZER_B);

    const eventId = await createPublishedEvent(a, {
      name: 'Segredo do organizador A',
      capacity: 3,
      price: '77,00',
      venue: 'Porão secreto',
    });
    const bought = await buyViaPartner(eventId, CARD_APPROVE_FAST, 'segredo@example.com');
    await waitForTicketStatus(bought.ticketId, 'confirmed', 5_000);

    // Lista: o evento de A não aparece para B.
    const list = await b.getText('/organizer');
    assert.equal(list.includes(eventId), false);
    assert.equal(list.includes('Segredo do organizador A'), false);

    // Endereço direto: 404 e nenhum dado do evento.
    const direct = await b.get(`/organizer/events/${eventId}`);
    assert.equal(direct.status, 404);
    const html = await direct.text();
    for (const leak of ['Segredo do organizador A', 'Porão secreto', 'R$ 77,00', bought.code]) {
      assert.equal(html.includes(leak), false, `dado vazou para B: ${leak}`);
    }

    // Operações pelo endereço direto também são bloqueadas.
    for (const action of ['publish', 'cancel'] as const) {
      const response = await b.postForm(`/organizer/events/${eventId}/${action}`, {});
      assert.equal(response.status, 404, `${action} deveria ser 404 para B`);
    }

    const checkin = await b.postForm(`/organizer/events/${eventId}/checkin`, { code: bought.code });
    assert.equal(checkin.status, 404);
    assert.equal((await checkin.text()).includes('Entrada liberada'), false);

    const edit = await b.postForm(`/organizer/events/${eventId}`, {
      name: 'Sequestrado',
      startsAt: '2030-01-01T20:00',
      venue: 'Lugar de B',
      capacity: '50',
      price: '1,00',
    });
    assert.equal(edit.status, 404);

    // O evento de A segue intacto.
    const owner = await a.getText(`/organizer/events/${eventId}`);
    assert.match(owner, /Segredo do organizador A/);
    assert.equal(owner.includes('Sequestrado'), false);
  });

  test('participante da seed não acessa a área de organizador', async () => {
    const a = await loginAs(ORGANIZER_A);
    const eventId = await createPublishedEvent(a, {
      name: 'Área restrita',
      capacity: 2,
      price: '10,00',
    });
    const participant = await loginAs(PARTICIPANT);

    const list = await participant.get('/organizer');
    assert.equal(list.status, 403);
    assert.equal((await list.text()).includes('Área restrita'), false);

    const direct = await participant.get(`/organizer/events/${eventId}`);
    assert.equal(direct.status, 403);
    assert.equal((await direct.text()).includes('Área restrita'), false);
  });

  test('participante recém-criado também não acessa a área de organizador', async () => {
    const a = await loginAs(ORGANIZER_A);
    const eventId = await createPublishedEvent(a, {
      name: 'Restrita para novo participante',
      capacity: 2,
      price: '10,00',
    });
    const participant = await signUpParticipant({
      name: 'Novo participante',
      email: `novo-${Date.now()}@example.com`,
    });

    const direct = await participant.get(`/organizer/events/${eventId}`);
    assert.equal(direct.status, 403);
    assert.equal((await direct.text()).includes('Restrita para novo participante'), false);
  });

  test('visitante é mandado para o login, sem ver dado algum', async () => {
    const a = await loginAs(ORGANIZER_A);
    const eventId = await createPublishedEvent(a, {
      name: 'Visitante bloqueado',
      capacity: 2,
      price: '10,00',
    });

    for (const path of ['/organizer', `/organizer/events/${eventId}`, '/organizer/events/new']) {
      const response = await fetch(`${BASE_URL}${path}`, { redirect: 'manual' });
      assert.equal(response.status, 302, `${path} deveria redirecionar`);
      assert.match(response.headers.get('location') ?? '', /^\/login/);
    }
  });

  test('organizador não compra pela vitrine e não vê "Meus ingressos" de participante', async () => {
    const a = await loginAs(ORGANIZER_A);
    const eventId = await createPublishedEvent(a, {
      name: 'Organizador na vitrine',
      capacity: 2,
      price: '10,00',
    });

    const page = await a.getText(`/events/${eventId}`);
    assert.equal(/name="cardNumber"/.test(page), false);

    const response = await a.get('/my-tickets');
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), '/organizer');
  });
});

describe('identidade — cadastro, login e logout', () => {
  test('cadastro cria participante e já autentica', async () => {
    const email = `cadastro-${Date.now()}@example.com`;
    const client = await signUpParticipant({ name: 'Pessoa Nova', email });
    const html = await client.getText('/my-tickets');
    assert.match(html, /Meus ingressos/);
    assert.match(html, /Pessoa Nova/);
  });

  test('e-mail repetido é rejeitado', async () => {
    const email = `repetido-${Date.now()}@example.com`;
    await signUpParticipant({ name: 'Primeira', email });
    const second = new Client();
    const response = await second.postForm('/signup', {
      name: 'Segunda',
      email,
      password: 'outra-senha-1',
    });
    assert.equal(response.status, 422);
    assert.match(await response.text(), /e-mail/i);
  });

  test('senha curta é rejeitada', async () => {
    const client = new Client();
    const response = await client.postForm('/signup', {
      name: 'Senha curta',
      email: `curta-${Date.now()}@example.com`,
      password: '123',
    });
    assert.equal(response.status, 422);
    assert.match(await response.text(), /8 caracteres/);
  });

  test('organizador não se cadastra pelo produto: cadastro sempre cria participante', async () => {
    const email = `papel-${Date.now()}@example.com`;
    const client = await signUpParticipant({ name: 'Tentando ser organizador', email });
    const response = await client.get('/organizer');
    assert.equal(response.status, 403);
  });

  test('senha errada não autentica', async () => {
    const client = new Client();
    const response = await client.postForm('/login', {
      email: ORGANIZER_A,
      password: 'senha-errada',
    });
    assert.equal(response.status, 401);
    assert.match(await response.text(), /inv[áa]lidos/i);
  });

  test('logout encerra a sessão', async () => {
    const client = await loginAs(ORGANIZER_A);
    assert.equal((await client.get('/organizer')).status, 200);
    const out = await client.postForm('/logout', {});
    assert.equal(out.status, 302);
    const after = await client.get('/organizer');
    assert.equal(after.status, 302);
    assert.match(after.headers.get('location') ?? '', /^\/login/);
  });

  test('cookie de sessão forjado é ignorado', async () => {
    const client = new Client();
    const response = await fetch(`${BASE_URL}/organizer`, {
      headers: { cookie: 'catraca_session=eyJ1aWQiOiJ1c3JfeHgiLCJleHAiOjk5OTk5OTk5OTl9.assinatura-falsa' },
      redirect: 'manual',
    });
    assert.equal(response.status, 302);
    assert.match(response.headers.get('location') ?? '', /^\/login/);
    assert.ok(client);
  });
});
