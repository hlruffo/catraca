import assert from 'node:assert/strict';
import test from 'node:test';
import { Client, signUpParticipant } from '../helpers/http.ts';

test('F01 na wave paralela: cadastro, sessão e autorização de participante', async () => {
  const email = `wave-f01-${Date.now()}@example.com`;
  const participant = await signUpParticipant({
    name: 'Participante da Wave F01',
    email,
  });

  const privateArea = await participant.get('/my-tickets');
  assert.equal(privateArea.status, 200);
  assert.match(await privateArea.text(), /Participante da Wave F01/);

  const organizerArea = await participant.get('/organizer');
  assert.equal(organizerArea.status, 403);

  const logout = await participant.postForm('/logout', {});
  assert.equal(logout.status, 302);

  const afterLogout = await participant.get('/my-tickets');
  assert.equal(afterLogout.status, 302);
  assert.match(afterLogout.headers.get('location') ?? '', /^\/login/);
});

test('F01 na wave paralela: credenciais inválidas não criam sessão', async () => {
  const client = new Client();
  const response = await client.postForm('/login', {
    email: `inexistente-${Date.now()}@example.com`,
    password: 'senha-incorreta',
  });
  assert.equal(response.status, 401);
});
