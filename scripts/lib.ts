import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { BaseError, createWalletClient, decodeErrorResult, http, type Address, type Hex, type Account } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevum, publicClient, explorerTx, tollgateAbi, tollgateWorksAbi } from "@tollgate/core";

export const env: Record<string, string> = Object.fromEntries(
  readFileSync(new URL("../.secrets/wallets.env", import.meta.url), "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.startsWith("#"))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);

export const account = (role: string) => privateKeyToAccount(env[`${role}_KEY`] as Hex);
export const wallet = (role: string) => createWalletClient({ account: account(role), chain: aevum, transport: http() });
export const addr = (role: string) => env[`${role}_ADDRESS`] as Address;

const evidencePath = new URL("../evidence/aevum.json", import.meta.url);
type Entry = { label: string; hash: Hex; block: string; status: string; reason?: string; gasUsed: string; at: string };

/** Records a mined transaction in evidence/aevum.json, reverted ones included. */
export async function record(label: string, hash: Hex) {
  const r = await publicClient.waitForTransactionReceipt({ hash });
  const reason = r.status === "reverted" ? await revertReason(hash, r.blockNumber) : undefined;
  const log: Entry[] = existsSync(evidencePath) ? JSON.parse(readFileSync(evidencePath, "utf8")) : [];
  log.push({ label, hash, block: r.blockNumber.toString(), status: r.status, ...(reason ? { reason } : {}), gasUsed: r.gasUsed.toString(), at: new Date().toISOString() });
  mkdirSync(new URL("../evidence/", import.meta.url), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(log, null, 2) + "\n");
  console.log(`${r.status === "success" ? "ok  " : "REV "} ${label.padEnd(48)} ${reason ? `[${reason}] ` : ""}${explorerTx(hash)}`);
  return r;
}

/** Sends a contract write and records it. `gas` set means: skip estimation, so a revert lands on-chain. */
export async function send(label: string, role: string, call: any, gas?: bigint) {
  const w = wallet(role);
  const hash = await w.writeContract({ ...call, account: w.account as Account, chain: aevum, type: "legacy", ...(gas ? { gas } : {}) });
  return record(label, hash);
}

/** Replays a mined transaction against the state before its block and decodes the custom error. */
async function revertReason(hash: Hex, block: bigint) {
  const tx = await publicClient.getTransaction({ hash });
  try {
    await publicClient.call({ account: tx.from, to: tx.to, data: tx.input, gas: tx.gas, blockNumber: block - 1n });
    return "no revert on replay";
  } catch (e) {
    const withData = e instanceof BaseError ? e.walk((x) => typeof (x as { data?: unknown }).data === "string") : null;
    const data = (withData as { data?: Hex } | null)?.data;
    if (!data) return "reverted";
    for (const abi of [tollgateAbi, tollgateWorksAbi]) {
      try {
        return decodeErrorResult({ abi, data }).errorName;
      } catch {}
    }
    return data;
  }
}
