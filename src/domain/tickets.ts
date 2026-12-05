/** Status de ingresso: rotulo na interface, valor na API (brief). */
export const TICKET_STATUSES = ['pending', 'confirmed', 'declined', 'cancelled', 'refunded'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  pending: 'pendente',
  confirmed: 'confirmado',
  declined: 'recusado',
  cancelled: 'cancelado',
  refunded: 'estornado',
};

/** R05: vagas ocupadas sao os ingressos pendentes mais os confirmados. */
export const OCCUPYING_STATUSES: readonly TicketStatus[] = ['pending', 'confirmed'];

export function occupiesSeat(status: TicketStatus): boolean {
  return OCCUPYING_STATUSES.includes(status);
}

/**
 * Transicoes permitidas. Terminais: declined, cancelled, refunded.
 * R11 depende disso: resposta tardia do gateway nao altera ingresso cancelado
 * nem estornado.
 */
const ALLOWED_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  pending: ['confirmed', 'declined', 'cancelled'],
  confirmed: ['refunded'],
  declined: [],
  cancelled: [],
  refunded: [],
};

export function canTransition(from: TicketStatus, to: TicketStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

/** R05: vagas disponiveis. Em evento cancelado, zero. */
export function availableSeats(input: {
  capacity: number;
  occupiedSeats: number;
  eventStatus: 'draft' | 'published' | 'cancelled';
}): number {
  if (input.eventStatus === 'cancelled') return 0;
  return Math.max(0, input.capacity - input.occupiedSeats);
}

/** R10: mensagens exatas do check-in, na ordem exata de avaliacao. */
export const CHECKIN_MESSAGES = {
  invalidTicket: 'Ingresso inválido para este evento',
  eventCancelled: 'Evento cancelado',
  notConfirmed: 'Ingresso não confirmado',
  alreadyUsed: 'Ingresso já utilizado',
  allowed: 'Entrada liberada',
} as const;

export type CheckinOutcome = keyof typeof CHECKIN_MESSAGES;

export type CheckinSubject =
  | { found: false }
  | {
      found: true;
      belongsToEvent: boolean;
      eventCancelled: boolean;
      status: TicketStatus;
      checkedIn: boolean;
    };

/**
 * Resolve o resultado do check-in. A primeira situacao verdadeira da lista de
 * R10, na ordem, define a mensagem. Funcao pura: o efeito (marcar checked_in)
 * fica no servico.
 */
export function resolveCheckin(subject: CheckinSubject): CheckinOutcome {
  // 1. O codigo nao existe ou e de outro evento.
  if (!subject.found || !subject.belongsToEvent) return 'invalidTicket';
  // 2. O evento esta cancelado.
  if (subject.eventCancelled) return 'eventCancelled';
  // 3. O ingresso nao esta confirmado.
  if (subject.status !== 'confirmed') return 'notConfirmed';
  // 4. O ingresso ja passou pelo check-in.
  if (subject.checkedIn) return 'alreadyUsed';
  // 5. Nenhuma das anteriores.
  return 'allowed';
}

export function checkinMessage(outcome: CheckinOutcome): string {
  return CHECKIN_MESSAGES[outcome];
}
