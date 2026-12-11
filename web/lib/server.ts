import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createWalletClient, decodeEventLog, getAbiItem, http, toEventSelector, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevum, addresses, deployBlock, tollgateAbi, type Scope } from "@tollgate/core";
import catalog from "@/content/catalog.json";
import registered from "../../deployments/works.json";

export type Work = {
  slug: string;
  workId: bigint;
  title: string;
  text: string;
  preview: string;
  contentHash: Hex;
  publisher: Address;
  trusted: boolean; // published by the demo publisher, not the staged rogue one
};

const read = (slug: string) => readFileSync(join(process.cwd(), "content", `${slug}.md`), "utf8");

export const works: Work[] = catalog.map((c) => {
  const text = read(c.slug);
  const reg = registered[c.slug as keyof typeof registered];
  const body = text.split("\n").slice(3).join("\n").trim();
  return {
    slug: c.slug,
    workId: BigInt(reg.workId),
    title: text.split("\n")[0].replace(/^# /, ""),
    text,
    preview: body.slice(0, body.indexOf("\n\n", 120) > 0 ? body.indexOf("\n\n", 120) : 400),
    contentHash: reg.contentHash as Hex,
    publisher: reg.publisher as Address,
    trusted: c.publisher === "PUBLISHER",
  };
});

export const workBySlug = (slug: string) => works.find((w) => w.slug === slug);

export const relayer = () =>
  createWalletClient({ account: privateKeyToAccount(process.env.RELAYER_KEY as Hex), chain: aevum, transport: http(undefined, { timeout: 30_000 }) });

export type LicenseEvent = {
  licensee: Address;
  workId: bigint;
  agent: Address;
  scope: Scope;
  price: bigint;
  expiresAt: bigint;
  tx: Hex;
  block: number;
  time: number;
  gasUsed: number;
};

const LICENSED_TOPIC = toEventSelector(getAbiItem({ abi: tollgateAbi, name: "Licensed" }));

/** Every Licensed event, newest first, from the explorer's log API (no 1,000-block RPC limit). */
export async function licenses(): Promise<LicenseEvent[]> {
  const url = `${aevum.blockExplorers.default.url}/api?module=logs&action=getLogs&fromBlock=${deployBlock}&toBlock=latest&address=${addresses.tollgate}&topic0=${LICENSED_TOPIC}`;
  const res = await fetch(url, { next: { revalidate: 5 } });
  const { result } = (await res.json()) as { result: any[] | string };
  if (!Array.isArray(result)) return [];
  return result
    .map((l) => {
      const { args } = decodeEventLog({ abi: tollgateAbi, eventName: "Licensed", data: l.data, topics: l.topics.filter(Boolean) });
      return {
        licensee: args.licensee,
        workId: args.workId,
        agent: args.agent,
        scope: args.scope as Scope,
        price: args.price,
        expiresAt: args.expiresAt,
        tx: l.transactionHash,
        block: parseInt(l.blockNumber, 16),
        time: parseInt(l.timeStamp, 16),
        gasUsed: parseInt(l.gasUsed, 16),
      };
    })
    .reverse();
}

/** In-memory sliding window. shortcut: per instance only; move to Redis if traffic is real. */
const hits = new Map<string, number[]>();
export function rateLimited(key: string, max: number, windowMs: number) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  recent.push(now);
  hits.set(key, recent);
  return recent.length > max;
}
