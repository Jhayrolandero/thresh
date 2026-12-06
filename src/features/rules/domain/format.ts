const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** $2,500 · $12,400: rule limits and readings are whole dollars. */
export function formatUsd(value: number): string {
  return usd.format(value);
}

const price = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const smallPrice = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const tinyPrice = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 8 });

/**
 * A price per unit, with the cents that matter: $57 (a whole-dollar level), $57.30, $0.5, $0.0312, $0.00001234.
 * Rule limits and readings for other signals are whole dollars (formatUsd); a price level is not.
 */
export function formatPrice(value: number): string {
  if (Number.isInteger(value)) return usd.format(value);
  const abs = Math.abs(value);
  return (abs >= 1 ? price : abs >= 0.01 ? smallPrice : tinyPrice).format(value);
}

/** 55% · 37.5% · −2.3% (a real minus sign); with sign, +4.1%. */
export function formatPct(value: number, { sign = false }: { sign?: boolean } = {}): string {
  const rounded = Math.round(value * 10) / 10;
  const text = `${Number.isInteger(rounded) ? Math.abs(rounded) : Math.abs(rounded).toFixed(1)}%`;
  if (rounded === 0) return text;
  if (rounded < 0) return `−${text}`;
  return sign ? `+${text}` : text;
}
