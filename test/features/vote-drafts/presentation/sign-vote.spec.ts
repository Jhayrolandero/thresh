import { beforeEach, describe, expect, it, vi } from "vitest";

const calls: string[] = [];
let wallets: unknown[] = [];

vi.mock("@/features/auth/presentation/solana-wallets", () => ({
  registerMobileWallet: vi.fn(async () => {
    calls.push("registerMobileWallet");
  }),
}));
vi.mock("@wallet-standard/app", () => ({
  getWallets: () => ({
    get: () => {
      calls.push("getWallets.get");
      return wallets;
    },
  }),
}));

const { signVoteTransaction, prepareWallets, SignVoteError } = await import("@/features/vote-drafts/presentation/sign-vote");

const MEMBER = "Cu3G133yE26aXhm5ZfRz8DnYc31zWkfvsFNroeVWyD2f";
const OTHER = "BpAeuUfG2SgkHyhPtjpEG2dtcm7i2kq9DPG33pBC2GE4";

function fakeWallet(name: string, connectTo: string, signed = new Uint8Array([9, 9])) {
  const account = { address: connectTo, chains: ["solana:devnet"] };
  const signTransaction = vi.fn(async () => [{ signedTransaction: signed }]);
  return {
    wallet: {
      name,
      chains: ["solana:devnet"],
      accounts: [] as unknown[],
      features: {
        "standard:connect": { connect: vi.fn(async () => ({ accounts: [account] })) },
        "solana:signTransaction": { signTransaction },
      },
    },
    signTransaction,
  };
}

beforeEach(() => {
  calls.length = 0;
  wallets = [];
});

describe("signVoteTransaction", () => {
  it("registers the phone wallet before it looks for one, so a member back with a session (no login dialog) can sign", async () => {
    // The Mobile Wallet Adapter only appears once registered: model that.
    const { wallet, signTransaction } = fakeWallet("Mobile Wallet Adapter", MEMBER, new Uint8Array([1, 2, 3]));
    const { registerMobileWallet } = await import("@/features/auth/presentation/solana-wallets");
    vi.mocked(registerMobileWallet).mockImplementationOnce(async () => {
      calls.push("registerMobileWallet");
      wallets = [wallet];
    });

    const signed = await signVoteTransaction(MEMBER, "Mobile Wallet Adapter", btoa("tx"), "devnet");

    expect(calls).toEqual(["registerMobileWallet", "getWallets.get"]);
    expect(signed).toBe(btoa(String.fromCharCode(1, 2, 3)));
    expect(signTransaction).toHaveBeenCalledWith(expect.objectContaining({ chain: "solana:devnet", account: expect.objectContaining({ address: MEMBER }) }));
  });

  it("refuses when the wallet is on another account than the logged-in one", async () => {
    wallets = [fakeWallet("Phantom", OTHER).wallet];
    const failure = signVoteTransaction(MEMBER, "Phantom", btoa("tx"), "devnet");
    await expect(failure).rejects.toBeInstanceOf(SignVoteError);
    await expect(signVoteTransaction(MEMBER, "Phantom", btoa("tx"), "devnet")).rejects.toThrow(/logged in as/);
  });

  it("says so when no wallet here can sign", async () => {
    await expect(signVoteTransaction(MEMBER, null, btoa("tx"), "devnet")).rejects.toThrow(/No wallet in this browser/);
  });

  it("prepareWallets registers the shared adapters (the panel calls it on mount)", async () => {
    await prepareWallets();
    expect(calls).toEqual(["registerMobileWallet"]);
  });
});
