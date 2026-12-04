const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** $2,500 · $12,400: rule limits and readings are whole dollars. */
export function formatUsd(value: number): string {
  return usd.format(value);
}

/** 55% · 37.5% · −2.3% (a real minus sign); with sign, +4.1%. */
export function formatPct(value: number, { sign = false }: { sign?: boolean } = {}): string {
  const rounded = Math.round(value * 10) / 10;
  const text = `${Number.isInteger(rounded) ? Math.abs(rounded) : Math.abs(rounded).toFixed(1)}%`;
  if (rounded === 0) return text;
  if (rounded < 0) return `−${text}`;
  return sign ? `+${text}` : text;
}
