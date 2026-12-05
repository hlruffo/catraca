import assert from 'node:assert/strict';
import test, { describe } from 'node:test';
import {
  availableSeats,
  canTransition,
  CHECKIN_MESSAGES,
  occupiesSeat,
  resolveCheckin,
  TICKET_STATUS_LABELS,
  type TicketStatus,
} from '../../src/domain/tickets.ts';

describe('status do ingresso — rótulo na interface, valor na API', () => {
  test('os cinco status têm o rótulo do brief', () => {
    assert.deepEqual(TICKET_STATUS_LABELS, {
      pending: 'pendente',
      confirmed: 'confirmado',
      declined: 'recusado',
      cancelled: 'cancelado',
      refunded: 'estornado',
    });
  });
});

describe('R05 — vagas ocupadas e disponíveis', () => {
  test('pendente e confirmado ocupam vaga; os demais não', () => {
    assert.equal(occupiesSeat('pending'), true);
    assert.equal(occupiesSeat('confirmed'), true);
    assert.equal(occupiesSeat('declined'), false);
    assert.equal(occupiesSeat('cancelled'), false);
    assert.equal(occupiesSeat('refunded'), false);
  });

  test('vagas disponíveis = lotação - ocupadas', () => {
    assert.equal(availableSeats({ capacity: 5, occupiedSeats: 2, eventStatus: 'published' }), 3);
    assert.equal(availableSeats({ capacity: 5, occupiedSeats: 5, eventStatus: 'published' }), 0);
  });

  test('em evento cancelado, vagas disponíveis são zero', () => {
    assert.equal(availableSeats({ capacity: 5, occupiedSeats: 0, eventStatus: 'cancelled' }), 0);
  });

  test('nunca é negativo', () => {
    assert.equal(availableSeats({ capacity: 2, occupiedSeats: 7, eventStatus: 'published' }), 0);
  });
});

describe('R08/R11 — transições de status', () => {
  test('pendente pode virar confirmado, recusado ou cancelado', () => {
    assert.equal(canTransition('pending', 'confirmed'), true);
    assert.equal(canTransition('pending', 'declined'), true);
    assert.equal(canTransition('pending', 'cancelled'), true);
  });

  test('confirmado só pode virar estornado', () => {
    assert.equal(canTransition('confirmed', 'refunded'), true);
    assert.equal(canTransition('confirmed', 'declined'), false);
    assert.equal(canTransition('confirmed', 'pending'), false);
  });

  test('cancelado e estornado são terminais: resposta tardia do gateway não muda nada', () => {
    const terminais: TicketStatus[] = ['cancelled', 'refunded', 'declined'];
    for (const from of terminais) {
      for (const to of ['confirmed', 'declined', 'pending', 'refunded', 'cancelled'] as TicketStatus[]) {
        assert.equal(canTransition(from, to), false, `${from} -> ${to} deveria ser proibido`);
      }
    }
  });
});

describe('R10 — ordem exata das mensagens de check-in', () => {
  test('1. código inexistente', () => {
    assert.equal(resolveCheckin({ found: false }), 'invalidTicket');
  });

  test('1. código de outro evento vem antes de qualquer outra situação', () => {
    const outcome = resolveCheckin({
      found: true,
      belongsToEvent: false,
      eventCancelled: true,
      status: 'pending',
      checkedIn: true,
    });
    assert.equal(outcome, 'invalidTicket');
  });

  test('2. evento cancelado vence "não confirmado" e "já utilizado"', () => {
    assert.equal(
      resolveCheckin({
        found: true,
        belongsToEvent: true,
        eventCancelled: true,
        status: 'pending',
        checkedIn: true,
      }),
      'eventCancelled',
    );
    assert.equal(
      resolveCheckin({
        found: true,
        belongsToEvent: true,
        eventCancelled: true,
        status: 'refunded',
        checkedIn: true,
      }),
      'eventCancelled',
    );
  });

  test('3. ingresso não confirmado vence "já utilizado"', () => {
    for (const status of ['pending', 'declined', 'cancelled', 'refunded'] as TicketStatus[]) {
      assert.equal(
        resolveCheckin({
          found: true,
          belongsToEvent: true,
          eventCancelled: false,
          status,
          checkedIn: true,
        }),
        'notConfirmed',
        `status ${status} deveria cair em "não confirmado"`,
      );
    }
  });

  test('4. ingresso já utilizado', () => {
    assert.equal(
      resolveCheckin({
        found: true,
        belongsToEvent: true,
        eventCancelled: false,
        status: 'confirmed',
        checkedIn: true,
      }),
      'alreadyUsed',
    );
  });

  test('5. entrada liberada', () => {
    assert.equal(
      resolveCheckin({
        found: true,
        belongsToEvent: true,
        eventCancelled: false,
        status: 'confirmed',
        checkedIn: false,
      }),
      'allowed',
    );
  });

  test('as mensagens são exatamente as do brief', () => {
    assert.deepEqual(CHECKIN_MESSAGES, {
      invalidTicket: 'Ingresso inválido para este evento',
      eventCancelled: 'Evento cancelado',
      notConfirmed: 'Ingresso não confirmado',
      alreadyUsed: 'Ingresso já utilizado',
      allowed: 'Entrada liberada',
    });
  });
});
