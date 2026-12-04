/**
 * Creates, once, the devnet test Squad the e2e checks log in to (pnpm e2e:squad-setup).
 *
 * - The e2e member keypair lives in .keys/e2e-member.json (gitignored, 0600): made here if missing.
 * - The Squad (Squads v4, devnet): one member (that keypair, all permissions), threshold 1,
 *   no config authority, no rent collector. Thresh's devnet proposer (THRESH_PROPOSER_SECRET)
 *   pays the rent and fees in devnet SOL and is not a member.
 * - Its address goes into .env as E2E_SQUAD_MULTISIG.
 *
 * Idempotent: when E2E_SQUAD_MULTISIG already names a devnet Squad with the member in it, it does nothing.
 * Prints addresses and signatures only: never a key or the RPC URL.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import * as multisig from "@sqds/multisig";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { config } from "dotenv";

import { readSolanaRpcUrl } from "@/features/treasury/data/solana/solana-env";
import { readProposerSecret } from "@/features/vote-drafts/data/draft-env";

config({ quiet: true });

const ENV_PATH = resolve(".env");
const E2E_MEMBER_KEY_PATH = resolve(".keys/e2e-member.json");

function loadOrCreateMember(): Keypair {
  if (existsSync(E2E_MEMBER_KEY_PATH)) {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(E2E_MEMBER_KEY_PATH, "utf8")) as number[]));
  }
  const member = Keypair.generate();
  mkdirSync(dirname(E2E_MEMBER_KEY_PATH), { recursive: true });
  writeFileSync(E2E_MEMBER_KEY_PATH, JSON.stringify(Array.from(member.secretKey)), { mode: 0o600 });
  chmodSync(E2E_MEMBER_KEY_PATH, 0o600);
  console.log("made the e2e member keypair:", member.publicKey.toBase58());
  return member;
}

async function hasMember(connection: Connection, address: string, member: PublicKey): Promise<boolean> {
  try {
    const account = await multisig.accounts.Multisig.fromAccountAddress(connection, new PublicKey(address));
    return account.members.some((m) => m.key.equals(member));
  } catch {
    return false;
  }
}

function writeEnvValue(name: string, value: string) {
  const text = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, "utf8") : "";
  const line = `${name}=${value}`;
  const pattern = new RegExp(`^${name}=.*$`, "m");
  const next = pattern.test(text) ? text.replace(pattern, () => line) : `${text}${text.endsWith("\n") || text === "" ? "" : "\n"}${line}\n`;
  writeFileSync(ENV_PATH, next);
}

async function main() {
  const connection = new Connection(readSolanaRpcUrl("devnet"), "confirmed");
  const member = loadOrCreateMember();

  const existing = process.env.E2E_SQUAD_MULTISIG?.trim();
  if (existing && (await hasMember(connection, existing, member.publicKey))) {
    console.log("E2E_SQUAD_MULTISIG is already a devnet Squad with the e2e member:", existing);
    return;
  }

  const secret = readProposerSecret("devnet");
  if (!secret) throw new Error("THRESH_PROPOSER_SECRET is not set: it pays for the devnet Squad");
  const payer = Keypair.fromSecretKey(secret);
  const balance = await connection.getBalance(payer.publicKey);
  console.log("payer balance (devnet SOL):", balance / 1e9);

  const createKey = Keypair.generate();
  const [multisigPda] = multisig.getMultisigPda({ createKey: createKey.publicKey });
  const [programConfigPda] = multisig.getProgramConfigPda({});
  const programConfig = await multisig.accounts.ProgramConfig.fromAccountAddress(connection, programConfigPda);

  const signature = await multisig.rpc.multisigCreateV2({
    connection,
    treasury: programConfig.treasury,
    createKey,
    creator: payer,
    multisigPda,
    configAuthority: null,
    threshold: 1,
    members: [{ key: member.publicKey, permissions: multisig.types.Permissions.all() }],
    timeLock: 0,
    rentCollector: null,
    sendOptions: { skipPreflight: false },
  });
  const latest = await connection.getLatestBlockhash();
  await connection.confirmTransaction({ signature, ...latest }, "confirmed");

  const address = multisigPda.toBase58();
  if (!(await hasMember(connection, address, member.publicKey))) throw new Error(`created ${address} but cannot read the member back`);
  writeEnvValue("E2E_SQUAD_MULTISIG", address);
  console.log("created the e2e Squad:", address);
  console.log("member:", member.publicKey.toBase58());
  console.log("signature:", signature, `https://explorer.solana.com/tx/${signature}?cluster=devnet`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
