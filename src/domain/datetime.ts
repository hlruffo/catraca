/**
 * Conversoes entre instantes (UTC no banco) e a hora de parede do fuso da
 * aplicacao. O brief deixa o fuso livre; usamos um fuso fixo configuravel.
 */

type Parts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  offsetMinutes: number;
};

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'longOffset',
  });
  formatterCache.set(timeZone, formatter);
  return formatter;
}

function partsIn(date: Date, timeZone: string): Parts {
  const map: Record<string, string> = {};
  for (const part of formatterFor(timeZone).formatToParts(date)) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  // `longOffset` devolve "GMT-03:00" ou "GMT" quando o offset e zero.
  const raw = map.timeZoneName ?? 'GMT';
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(raw);
  let offsetMinutes = 0;
  if (match) {
    const sign = match[1] === '-' ? -1 : 1;
    offsetMinutes = sign * (Number(match[2]) * 60 + Number(match[3]));
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    second: Number(map.second),
    offsetMinutes,
  };
}

function pad(value: number, size = 2): string {
  return String(Math.abs(value)).padStart(size, '0');
}

/** Formata um instante como ISO-8601 com offset: "2026-12-05T21:00:00-03:00". */
export function toOffsetIso(date: Date, timeZone: string): string {
  const p = partsIn(date, timeZone);
  const sign = p.offsetMinutes < 0 ? '-' : '+';
  const offset = `${sign}${pad(Math.trunc(p.offsetMinutes / 60))}:${pad(p.offsetMinutes % 60)}`;
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}:${pad(p.second)}${offset}`;
}

/** Formata um instante para leitura humana: "05/12/2026 21:00". */
export function formatHuman(date: Date, timeZone: string): string {
  const p = partsIn(date, timeZone);
  return `${pad(p.day)}/${pad(p.month)}/${pad(p.year, 4)} ${pad(p.hour)}:${pad(p.minute)}`;
}

/** Valor para `<input type="datetime-local">`: "2026-12-05T21:00". */
export function toLocalInputValue(date: Date, timeZone: string): string {
  const p = partsIn(date, timeZone);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}T${pad(p.hour)}:${pad(p.minute)}`;
}

/**
 * Interpreta "2026-12-05T21:00" (ou com segundos) como hora de parede no fuso
 * informado e devolve o instante correspondente. Devolve `null` se o formato
 * nao for reconhecido.
 */
export function fromLocalInput(raw: string, timeZone: string): Date | null {
  const value = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) return null;
  const [, y, mo, d, h, mi, s] = match;
  const naiveUtc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(s ?? 0));
  if (!Number.isFinite(naiveUtc)) return null;

  // Duas passadas resolvem o offset correto mesmo em bordas de horario de verao.
  let offset = partsIn(new Date(naiveUtc), timeZone).offsetMinutes;
  let instant = naiveUtc - offset * 60_000;
  offset = partsIn(new Date(instant), timeZone).offsetMinutes;
  instant = naiveUtc - offset * 60_000;

  const result = new Date(instant);
  if (Number.isNaN(result.getTime())) return null;
  // Guarda contra datas impossiveis ("2026-02-31" viraria marco).
  const back = partsIn(result, timeZone);
  if (back.year !== Number(y) || back.month !== Number(mo) || back.day !== Number(d)) return null;
  return result;
}
