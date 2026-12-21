import assert from 'node:assert/strict';
import test from 'node:test';
import { BASE_URL, createPublishedEvent, loginAs, ORGANIZER_A, ORGANIZER_B } from '../helpers/http.ts';

test('F02 na wave paralela: organizador publica e visitante encontra evento', async () => {
  const organizer = await loginAs(ORGANIZER_A);
  const eventId = await createPublishedEvent(organizer, {
    name: 'Evento da Wave F02',
    capacity: 25,
    price: '42,50',
    venue: 'Centro de Eventos',
  });

  const publicPage = await fetch(`${BASE_URL}/events/${eventId}`);
  assert.equal(publicPage.status, 200);
  const html = await publicPage.text();
  assert.match(html, /Evento da Wave F02/);
  assert.match(html, /R\$ 42,50/);
});

test('F02 na wave paralela: eventos continuam isolados por organizador', async () => {
  const owner = await loginAs(ORGANIZER_A);
  const other = await loginAs(ORGANIZER_B);
  const eventId = await createPublishedEvent(owner, {
    name: 'Evento privado da Wave F02',
    capacity: 10,
    price: '15,00',
  });

  const listing = await other.getText('/organizer');
  assert.equal(listing.includes(eventId), false);

  const direct = await other.get(`/organizer/events/${eventId}`);
  assert.equal(direct.status, 404);
});
