export const EVENT_STATUSES = ['draft', 'published', 'cancelled'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export const EVENT_STATUS_LABELS: Record<EventStatus, string> = {
  draft: 'rascunho',
  published: 'publicado',
  cancelled: 'cancelado',
};

export type EventRecord = {
  id: string;
  organizerId: string;
  name: string;
  startsAt: Date;
  venue: string;
  capacity: number;
  priceCents: number;
  status: EventStatus;
  publishedAt: Date | null;
  cancelledAt: Date | null;
};

/** R02: so evento publicado e nao cancelado aparece na vitrine/API e vende. */
export function isOnSale(event: Pick<EventRecord, 'status'>): boolean {
  return event.status === 'published';
}

/** Normaliza os campos textuais do evento antes da validação/persistência. */
export function normalizeEventText(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

export type EventInputErrors = Partial<Record<'name' | 'startsAt' | 'venue' | 'capacity' | 'priceCents', string>>;

export type ValidatedEventInput = {
  name: string;
  startsAt: Date;
  venue: string;
  capacity: number;
  priceCents: number;
};

export type RawEventInput = {
  name: string;
  startsAt: Date | null;
  venue: string;
  capacity: number | null;
  priceCents: number | null;
};

/**
 * R01: nome, data/hora de inicio no futuro, local, lotacao inteira >= 1 e preco
 * em centavos > 0. Vale na criacao e na edicao.
 */
export function validateEventInput(
  input: RawEventInput,
  now: Date,
): { ok: true; value: ValidatedEventInput } | { ok: false; errors: EventInputErrors } {
  const errors: EventInputErrors = {};

  const name = normalizeEventText(input.name);
  if (name.length === 0) errors.name = 'Informe o nome do evento.';
  else if (name.length > 160) errors.name = 'O nome deve ter no maximo 160 caracteres.';

  const venue = normalizeEventText(input.venue);
  if (venue.length === 0) errors.venue = 'Informe o local do evento.';
  else if (venue.length > 160) errors.venue = 'O local deve ter no maximo 160 caracteres.';

  if (input.startsAt === null) {
    errors.startsAt = 'Informe uma data e hora de inicio validas.';
  } else if (input.startsAt.getTime() <= now.getTime()) {
    errors.startsAt = 'A data de inicio precisa estar no futuro.';
  }

  if (input.capacity === null || !Number.isInteger(input.capacity)) {
    errors.capacity = 'A lotacao deve ser um numero inteiro.';
  } else if (input.capacity < 1) {
    errors.capacity = 'A lotacao minima e 1.';
  }

  if (input.priceCents === null) {
    errors.priceCents = 'O preco deve ser maior que zero.';
  } else if (!Number.isInteger(input.priceCents) || input.priceCents <= 0) {
    errors.priceCents = 'O preco deve ser maior que zero.';
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name,
      venue,
      startsAt: input.startsAt as Date,
      capacity: input.capacity as number,
      priceCents: input.priceCents as number,
    },
  };
}

/** R03: a lotacao nunca pode ficar menor que as vagas ocupadas. */
export function capacityChangeIsAllowed(newCapacity: number, occupiedSeats: number): boolean {
  return newCapacity >= occupiedSeats;
}
