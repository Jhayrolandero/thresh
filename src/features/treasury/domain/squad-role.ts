/** Member permission bits of Squads v4 (state/multisig.rs Permission): Initiate 1, Vote 2, Execute 4. */
const INITIATE = 1;
const VOTE = 2;
const EXECUTE = 4;

/** What a member can do in a Squad, in the words the cards use (brief: "votes / proposes only"). */
export type SquadRole = "votes" | "proposes only" | "executes only" | "no permissions";

export function squadRole(permissions: number): SquadRole {
  if (permissions & VOTE) return "votes";
  if (permissions & INITIATE) return "proposes only";
  if (permissions & EXECUTE) return "executes only";
  return "no permissions";
}
