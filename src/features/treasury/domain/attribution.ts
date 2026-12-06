/** Shown wherever CoinGecko data appears (hackathon rule). Plain module: safe to import from UI. */
export const COINGECKO_ATTRIBUTION = "Data by CoinGecko API";

/**
 * The text with the CoinGecko credit as its last line, exactly once. The model sometimes writes the credit itself
 * (it sees it in tool results); those copies are dropped so the credit isn't shown twice.
 */
export function withCoinGeckoAttribution(text: string): string {
  const body = text
    .split("\n")
    .filter((line) => line.trim().replace(/[*_.]/g, "").toLowerCase() !== COINGECKO_ATTRIBUTION.toLowerCase())
    .join("\n")
    .trimEnd();
  return body ? `${body}\n\n${COINGECKO_ATTRIBUTION}` : COINGECKO_ATTRIBUTION;
}
