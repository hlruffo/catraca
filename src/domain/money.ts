/** Formata centavos como moeda brasileira: 10000 -> "R$ 100,00". */
export function formatBrl(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const reais = Math.trunc(abs / 100).toLocaleString('pt-BR');
  const rest = String(abs % 100).padStart(2, '0');
  return `${negative ? '-' : ''}R$ ${reais},${rest}`;
}

/**
 * Converte o preco digitado no formulario (aceita "100", "100,50", "100.50")
 * em centavos. Devolve `null` quando o valor nao e um preco valido (R01: > 0).
 */
export function parsePriceToCents(raw: string): number | null {
  const trimmed = raw.trim().replace(/^R\$\s*/i, '');
  if (trimmed === '') return null;
  // Em pt-BR a virgula e o separador decimal; o ponto e separador de milhar.
  const normalized = trimmed.includes(',')
    ? trimmed.replace(/\./g, '').replace(',', '.')
    : trimmed;
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const cents = Math.round(Number.parseFloat(normalized) * 100);
  if (!Number.isFinite(cents) || cents <= 0) return null;
  return cents;
}
