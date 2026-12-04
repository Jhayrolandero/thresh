/**
 * A rule's own action on a break (the rules feature stores it in the check as
 * onBreak): swap part of one coin the vault holds into another token. Plain
 * data, so the drafter does not depend on how rules are stored.
 */
export type SwapToken = { symbol: string; mint: string; decimals: number };

export type SwapAmount = { percent: number } | { units: string };

export type SwapAction = { kind: "swap"; from: string; to: SwapToken; amount: SwapAmount };
