/**
 * O numero do cartao tem 16 digitos. Fora disso a compra e rejeitada antes de
 * criar o ingresso (brief, secao do gateway simulado).
 */
export function isValidCardNumber(raw: unknown): raw is string {
  return typeof raw === 'string' && /^\d{16}$/.test(raw.trim());
}

export function normalizeCardNumber(raw: string): string {
  return raw.trim();
}

/**
 * Token mascarado persistido no job de pagamento. O PAN completo nunca e
 * guardado: o gateway simulado decide pelo final do cartao.
 */
export function maskCardNumber(cardNumber: string): string {
  return `************${cardNumber.slice(-4)}`;
}

/** Ultimos 4 digitos de um cartao ou de um token mascarado. */
export function cardLast4(value: string): string {
  return value.slice(-4);
}

/** Validacao de e-mail suficiente para o contrato da API (422 invalid_request). */
export function isValidEmail(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const value = raw.trim();
  if (value.length === 0 || value.length > 254) return false;
  if (/\s/.test(value)) return false;
  return /^[^@]+@[^@.]+(\.[^@.]+)+$/.test(value);
}
