import { randomInt } from 'node:crypto';

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
/** Sem 0/O/1/I para o codigo ser legivel e digitavel no check-in (R09/R10). */
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomString(alphabet: string, length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) out += alphabet[randomInt(alphabet.length)];
  return out;
}

export function newEventId(): string {
  return `evt_${randomString(ID_ALPHABET, 10)}`;
}

export function newTicketId(): string {
  return `tkt_${randomString(ID_ALPHABET, 10)}`;
}

export function newUserId(): string {
  return `usr_${randomString(ID_ALPHABET, 10)}`;
}

export function newApiKeyId(): string {
  return `pk_${randomString(ID_ALPHABET, 10)}`;
}

/** R09: codigo de ingresso de 8 caracteres, unico (unicidade garantida no banco). */
export function newTicketCode(): string {
  return randomString(CODE_ALPHABET, 8);
}

export function normalizeTicketCode(raw: string): string {
  return raw.trim().toUpperCase();
}
