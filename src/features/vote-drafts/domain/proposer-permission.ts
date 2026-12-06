/** Squads v4 permission bits (state/multisig.rs): Initiate 1, Vote 2, Execute 4. */
const INITIATE = 1;

/** Whether these Squads permission bits include Propose (Initiate): who may create a vault transaction and its proposal. */
export const canInitiate = (permissions: number) => (permissions & INITIATE) !== 0;
