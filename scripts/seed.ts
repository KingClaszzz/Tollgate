// Sets up the demo on Aevum: funds the test wallets, registers the catalog, seals one work with
// ML-DSA-65, and gives the licensee a balance and a capped READ-only session for its agent.
// Safe to re-run: finished steps are skipped.
//   node --experimental-strip-types scripts/seed.ts
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { erc20Abi, parseEther, parseEventLogs, bytesToHex, hexToBytes, keccak256, type Hex } from "viem";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { addresses, publicClient, tollgateAbi, tollgateWorksAbi, contentHash } from "@tollgate/core";
import { env, addr, wallet, record, send } from "./lib.ts";

const content = (slug: string) => readFileSync(new URL(`../web/content/${slug}.md`, import.meta.url), "utf8");
const catalog: { slug: string; publisher: string; coauthorBps: number; price: string[]; duration: number[]; seal: boolean }[] =
  JSON.parse(readFileSync(new URL("../web/content/catalog.json", import.meta.url), "utf8"));
const worksPath = new URL("../deployments/works.json", import.meta.url);
const registered: Record<string, { workId: string; contentHash: Hex; publisher: string }> = existsSync(worksPath)
  ? JSON.parse(readFileSync(worksPath, "utf8"))
  : {};

const gas = (a: string) => publicClient.getBalance({ address: addr(a) });
const usd = (a: string) => publicClient.readContract({ address: addresses.token, abi: erc20Abi, functionName: "balanceOf", args: [addr(a)] });

// 1. Gas for everyone who sends transactions, tUSD8 for the licensee.
for (const [role, amount] of [["PUBLISHER", "0.4"], ["ROGUE_PUBLISHER", "0.1"], ["LICENSEE", "0.2"]] as const) {
  if ((await gas(role)) < parseEther("0.05")) {
    await record(`fund ${role.toLowerCase()} with ${amount} tQDAY`, await wallet("DEPLOYER").sendTransaction({ to: addr(role), value: parseEther(amount), type: "legacy" }));
  }
}
if ((await usd("LICENSEE")) < 500_000n && (await publicClient.readContract({ address: addresses.tollgate, abi: tollgateAbi, functionName: "balanceOf", args: [addr("LICENSEE")] })) === 0n) {
  await send("fund licensee with 1 tUSD8", "DEPLOYER", { address: addresses.token, abi: erc20Abi, functionName: "transfer", args: [addr("LICENSEE"), 1_000_000n] });
}

// 2. Register the catalog.
for (const w of catalog) {
  if (registered[w.slug]) continue;
  const hash = contentHash(content(w.slug));
  const terms = {
    contentHash: hash,
    price: w.price.map(BigInt) as [bigint, bigint, bigint],
    duration: w.duration as [number, number, number],
    splits: w.coauthorBps ? [{ recipient: addr("COAUTHOR"), bps: w.coauthorBps }] : [],
    uri: `urn:tollgate:${w.publisher === "PUBLISHER" ? "ledger-review" : "unverified"}:${w.slug}`,
  };
  const r = await send(`register "${w.slug}"`, w.publisher, { address: addresses.works, abi: tollgateWorksAbi, functionName: "register", args: [terms] });
  const [ev] = parseEventLogs({ abi: tollgateWorksAbi, logs: r.logs, eventName: "WorkRegistered" });
  registered[w.slug] = { workId: ev.args.workId.toString(), contentHash: hash, publisher: addr(w.publisher) };
  writeFileSync(worksPath, JSON.stringify(registered, null, 2) + "\n");
}

// 3. Seal with ML-DSA-65. The key comes from PQ_SEED; only its hash goes on-chain.
const pq = ml_dsa65.keygen(hexToBytes(env.PQ_SEED as Hex));
const pqKey = bytesToHex(pq.publicKey);
for (const w of catalog.filter((w) => w.seal)) {
  const id = BigInt(registered[w.slug].workId);
  if (await publicClient.readContract({ address: addresses.works, abi: tollgateWorksAbi, functionName: "isSealed", args: [id] })) continue;
  const digest = await publicClient.readContract({ address: addresses.works, abi: tollgateWorksAbi, functionName: "sealDigest", args: [id, keccak256(pqKey)] });
  const sig = bytesToHex(ml_dsa65.sign(hexToBytes(digest), pq.secretKey));
  await send(`seal "${w.slug}" with ML-DSA-65`, w.publisher, { address: addresses.works, abi: tollgateWorksAbi, functionName: "seal", args: [id, pqKey, sig] }, 6_000_000n);
}

// 4. Licensee: deposit, READ-only capped session for the agent, publisher allowlist.
const read = (functionName: string, args: unknown[]): Promise<any> => publicClient.readContract({ address: addresses.tollgate, abi: tollgateAbi, functionName, args } as any);
if ((await read("balanceOf", [addr("LICENSEE")])) === 0n) {
  await send("licensee approves Tollgate", "LICENSEE", { address: addresses.token, abi: erc20Abi, functionName: "approve", args: [addresses.tollgate, 600_000n] });
  await send("licensee deposits 0.6 tUSD8", "LICENSEE", { address: addresses.tollgate, abi: tollgateAbi, functionName: "deposit", args: [600_000n] });
}
const session = await read("sessionOf", [addr("LICENSEE"), addr("AGENT")]);
if (!session.active) {
  const limits = { maxPrice: 50_000n, dailyCap: 200_000n, totalCap: 500_000n, expiresAt: BigInt(Math.floor(Date.now() / 1000) + 21 * 86400), scopes: 1 };
  await send("grant agent a READ-only session (0.05 / 0.20 / 0.50)", "LICENSEE", { address: addresses.tollgate, abi: tollgateAbi, functionName: "grantSession", args: [addr("AGENT"), limits] });
}
if (!(await read("allowlistOn", [addr("LICENSEE")]))) {
  await send("allowlist The Ledger Review only", "LICENSEE", { address: addresses.tollgate, abi: tollgateAbi, functionName: "setAllowlist", args: [true, [addr("PUBLISHER")], true] });
}

console.log("\nworks:", registered);

