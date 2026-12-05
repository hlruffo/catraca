import assert from 'node:assert/strict';
import { toLocalInputValue } from '../../src/domain/datetime.ts';
import { config } from '../../src/config.ts';

export const BASE_URL = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
export const PARTNER_KEY = config.partnerApiKey;
export const SEED_PASSWORD = config.seedPassword;

export const ORGANIZER_A = 'ana@catraca.test';
export const ORGANIZER_B = 'bruno@catraca.test';
export const PARTICIPANT = 'carla@catraca.test';

export const CARD_APPROVE_FAST = '4000000000000001';
export const CARD_DECLINE_FAST = '4000000000000002';
export const CARD_APPROVE_SLOW = '4000000000000003';
export const CARD_DECLINE_SLOW = '4000000000000004';
export const CARD_OTHER = '4000000000009999';

/** Cliente HTTP com cookie jar, sem seguir redirects (para checar Location). */
export class Client {
  private cookies = new Map<string, string>();

  async request(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.cookies.size > 0) {
      headers.set(
        'cookie',
        [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; '),
      );
    }
    const response = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers,
      redirect: 'manual',
    });
    for (const raw of response.headers.getSetCookie()) {
      const [pair] = raw.split(';');
      const index = pair?.indexOf('=') ?? -1;
      if (index <= 0 || !pair) continue;
      const name = pair.slice(0, index);
      const value = pair.slice(index + 1);
      if (value === '' || /expires=thu, 01 jan 1970/i.test(raw)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    return response;
  }

  get(path: string): Promise<Response> {
    return this.request(path, { method: 'GET' });
  }

  postForm(path: string, fields: Record<string, string>): Promise<Response> {
    return this.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    });
  }

  async getText(path: string): Promise<string> {
    const response = await this.get(path);
    return response.text();
  }
}

export async function loginAs(email: string, password = SEED_PASSWORD): Promise<Client> {
  const client = new Client();
  const response = await client.postForm('/login', { email, password });
  assert.equal(response.status, 302, `login de ${email} falhou (${response.status})`);
  return client;
}

export async function signUpParticipant(input: {
  name: string;
  email: string;
  password?: string;
}): Promise<Client> {
  const client = new Client();
  const response = await client.postForm('/signup', {
    name: input.name,
    email: input.email,
    password: input.password ?? 'participante-teste-1',
  });
  assert.equal(response.status, 302, `cadastro de ${input.email} falhou (${response.status})`);
  return client;
}

/** Valor para `datetime-local` daqui a N dias, na hora de parede do fuso da app. */
export function futureInput(daysAhead = 30, hour = 21): string {
  const target = new Date(Date.now() + daysAhead * 86_400_000);
  const value = toLocalInputValue(target, config.timeZone);
  return `${value.slice(0, 11)}${String(hour).padStart(2, '0')}:00`;
}

export function pastInput(daysBehind = 1): string {
  const target = new Date(Date.now() - daysBehind * 86_400_000);
  return toLocalInputValue(target, config.timeZone);
}

export type EventDraft = {
  name?: string;
  startsAt?: string;
  venue?: string;
  capacity: number;
  price: string;
};

/** Cria um evento (rascunho) pela interface do organizador e devolve o id. */
export async function createEvent(client: Client, draft: EventDraft): Promise<string> {
  const response = await client.postForm('/organizer/events', {
    name: draft.name ?? `Evento ${Math.random().toString(36).slice(2, 8)}`,
    startsAt: draft.startsAt ?? futureInput(),
    venue: draft.venue ?? 'Bar do Porão',
    capacity: String(draft.capacity),
    price: draft.price,
  });
  assert.equal(response.status, 302, `criacao de evento falhou (${response.status})`);
  const location = response.headers.get('location') ?? '';
  const match = /\/organizer\/events\/([^?]+)/.exec(location);
  assert.ok(match, `Location inesperado na criacao: ${location}`);
  return match[1] as string;
}

export async function publishEvent(client: Client, eventId: string): Promise<void> {
  const response = await client.postForm(`/organizer/events/${eventId}/publish`, {});
  assert.equal(response.status, 302, `publicacao falhou (${response.status})`);
  assert.match(response.headers.get('location') ?? '', /flash=published/);
}

export async function createPublishedEvent(
  client: Client,
  draft: EventDraft,
): Promise<string> {
  const id = await createEvent(client, draft);
  await publishEvent(client, id);
  return id;
}

export async function cancelEvent(client: Client, eventId: string): Promise<Response> {
  return client.postForm(`/organizer/events/${eventId}/cancel`, {});
}

// --------------------------------------------------------------- API parceiros

export type PartnerEvent = {
  id: string;
  name: string;
  startsAt: string;
  priceCents: number;
  availableSeats: number;
};

export async function partnerRequest(
  path: string,
  init: RequestInit & { key?: string | null } = {},
): Promise<Response> {
  const { key = PARTNER_KEY, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (key !== null) headers.set('x-api-key', key);
  return fetch(`${BASE_URL}${path}`, { ...rest, headers });
}

export async function listPartnerEvents(key?: string | null): Promise<PartnerEvent[]> {
  const response = await partnerRequest('/api/partner/events', key === undefined ? {} : { key });
  assert.equal(response.status, 200);
  return (await response.json()) as PartnerEvent[];
}

export async function partnerPurchase(
  eventId: string,
  buyerEmail: string,
  cardNumber: string,
  key?: string | null,
): Promise<Response> {
  return partnerRequest(`/api/partner/events/${eventId}/purchases`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ buyerEmail, cardNumber }),
    ...(key === undefined ? {} : { key }),
  });
}

export type PartnerTicket = {
  ticketId: string;
  code: string;
  eventId: string;
  status: string;
  checkedIn: boolean;
};

export async function partnerTicket(ticketId: string, key?: string | null): Promise<Response> {
  return partnerRequest(`/api/partner/tickets/${ticketId}`, key === undefined ? {} : { key });
}

export async function buyViaPartner(
  eventId: string,
  cardNumber: string,
  buyerEmail = `parceiro-${Math.random().toString(36).slice(2, 8)}@example.com`,
): Promise<{ ticketId: string; code: string }> {
  const response = await partnerPurchase(eventId, buyerEmail, cardNumber);
  // O corpo e lido UMA vez: passar `await response.text()` como mensagem do assert
  // consome o stream mesmo quando a asercao passa, e o `json()` seguinte estoura.
  const text = await response.text();
  assert.equal(response.status, 202, `compra pela API falhou (${response.status}): ${text}`);
  const body = JSON.parse(text) as { ticketId: string; code: string; status: string };
  assert.equal(body.status, 'pending');
  return { ticketId: body.ticketId, code: body.code };
}

export async function ticketStatus(ticketId: string): Promise<string> {
  const response = await partnerTicket(ticketId);
  assert.equal(response.status, 200);
  return ((await response.json()) as PartnerTicket).status;
}

// ------------------------------------------------------------------- utilidades

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Espera `check` virar verdadeiro; devolve o ultimo valor observado. */
export async function waitUntil<T>(
  read: () => Promise<T>,
  check: (value: T) => boolean,
  options: { timeoutMs?: number; intervalMs?: number; label?: string } = {},
): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const intervalMs = options.intervalMs ?? 150;
  const deadline = Date.now() + timeoutMs;
  let last = await read();
  while (!check(last)) {
    if (Date.now() >= deadline) {
      throw new Error(
        `timeout de ${timeoutMs}ms esperando ${options.label ?? 'condicao'}; ultimo valor: ${JSON.stringify(last)}`,
      );
    }
    await sleep(intervalMs);
    last = await read();
  }
  return last;
}

export function waitForTicketStatus(
  ticketId: string,
  expected: string,
  timeoutMs = 10_000,
): Promise<string> {
  return waitUntil(() => ticketStatus(ticketId), (status) => status === expected, {
    timeoutMs,
    label: `ticket ${ticketId} virar ${expected}`,
  });
}

// --------------------------------------------------------- leitura de HTML

export function readMetric(html: string, key: string): string {
  const match = new RegExp(`data-metric="${key}">([^<]*)<`).exec(html);
  assert.ok(match, `metrica "${key}" nao encontrada na pagina de gestao`);
  return (match[1] as string).trim();
}

export function readCheckinMessage(html: string): string {
  const match = /data-checkin-message[^>]*>([^<]*)</.exec(html);
  assert.ok(match, 'mensagem de check-in nao encontrada');
  return (match[1] as string).trim();
}

export async function checkIn(client: Client, eventId: string, code: string): Promise<string> {
  const response = await client.postForm(`/organizer/events/${eventId}/checkin`, { code });
  assert.equal(response.status, 200, `check-in respondeu ${response.status}`);
  return readCheckinMessage(await response.text());
}

export async function dashboard(
  client: Client,
  eventId: string,
): Promise<Record<string, string>> {
  const html = await client.getText(`/organizer/events/${eventId}`);
  return {
    confirmed: readMetric(html, 'confirmed'),
    pending: readMetric(html, 'pending'),
    checkIns: readMetric(html, 'check-ins'),
    availableSeats: readMetric(html, 'available-seats'),
    revenue: readMetric(html, 'revenue'),
    refunded: readMetric(html, 'refunded'),
  };
}
