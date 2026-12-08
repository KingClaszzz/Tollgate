// Puts the contract's refusals on-chain as evidence, with a separate licensee (the deployer) so the
// demo licensee's balance and licenses are untouched. Each drill is simulated first to capture the
// revert reason, then sent with a fixed gas limit so the reverted transaction is mined.
//   node --experimental-strip-types scripts/drills.ts
import { readFileSync } from "node:fs";
import { erc20Abi, bytesToHex, hexToBytes, keccak256, toHex, type Hex } from "viem";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { addresses, domain, licenseRequestTypes, publicClient, tollgateAbi, tollgateWorksAbi, type LicenseRequest, type Scope } from "@tollgate/core";
import { account, addr, env, send } from "./lib.ts";

const works: Record<string, { workId: string }> = JSON.parse(readFileSync(new URL("../deployments/works.json", import.meta.url), "utf8"));
const catalog: { slug: string; publisher: string; coauthorBps: number; price: string[]; duration: number[] }[] =
  JSON.parse(readFileSync(new URL("../web/content/catalog.json", import.meta.url), "utf8"));
const id = (slug: string) => BigInt(works[slug].workId);
const W = { sealed: id("q-day-and-your-keys"), a: id("harvest-now-forge-later"), b: id("paying-machines"), rogue: id("premium-market-dataset") };
const LICENSEE = "DEPLOYER";

const workRead = (functionName: string, args: unknown[]): Promise<any> =>
  publicClient.readContract({ address: addresses.works, abi: tollgateWorksAbi, functionName, args } as any);
const gateRead = (functionName: string, args: unknown[]): Promise<any> =>
  publicClient.readContract({ address: addresses.tollgate, abi: tollgateAbi, functionName, args } as any);

function termsFor(slug: string, contentHash: Hex) {
  const c = catalog.find((x) => x.slug === slug)!;
  return {
    contentHash,
    price: c.price.map(BigInt) as [bigint, bigint, bigint],
    duration: c.duration as [number, number, number],
    splits: c.coauthorBps ? [{ recipient: addr("COAUTHOR"), bps: c.coauthorBps }] : [],
    uri: `urn:tollgate:${c.publisher === "PUBLISHER" ? "ledger-review" : "unverified"}:${slug}`,
  };
}

/** Mines a transaction that should revert; `record` decodes why from the mined transaction. */
const drill = (label: string, from: string, call: any) => send(`refused: ${label}`, from, call, 600_000n);

async function request(workId: bigint, scope: Scope, overrides: Partial<LicenseRequest> = {}) {
  const [price, , termsHash] = await workRead("quote", [workId, scope]);
  const req: LicenseRequest = {
    licensee: addr(LICENSEE),
    agent: addr("AGENT"),
    workId,
    scope,
    maxPrice: price,
    termsHash,
    requestId: toHex(crypto.getRandomValues(new Uint8Array(32))),
    deadline: BigInt(Math.floor(Date.now() / 1000) + 600),
    ...overrides,
  };
  const signature = await account("AGENT").signTypedData({ domain, types: licenseRequestTypes, primaryType: "LicenseRequest", message: req });
  return { address: addresses.tollgate, abi: tollgateAbi, functionName: "license", args: [req, signature] };
}

// 1. Shorten READ licenses to one day. The sealed work needs an ML-DSA-65 signature to do it.
for (const slug of Object.keys(works)) {
  const workId = id(slug);
  const info = await workRead("workOf", [workId]);
  const terms = termsFor(slug, info.contentHash);
  if (info.duration[0] === terms.duration[0]) continue;
  const publisher = catalog.find((c) => c.slug === slug)!.publisher;
  if (workId === W.sealed) {
    await drill(`ECDSA-only terms change on sealed "${slug}"`, publisher, { address: addresses.works, abi: tollgateWorksAbi, functionName: "updateTerms", args: [workId, terms] });
    const pq = ml_dsa65.keygen(hexToBytes(env.PQ_SEED as Hex));
    const digest = await workRead("updateDigest", [workId, await workRead("previewTermsHash", [workId, terms])]);
    const sig = bytesToHex(ml_dsa65.sign(hexToBytes(digest), pq.secretKey));
    // Submitted by the deployer, not the owner: the post-quantum signature is the authority.
    await send(`ML-DSA-65 signed terms update on sealed "${slug}"`, "DEPLOYER", { address: addresses.works, abi: tollgateWorksAbi, functionName: "updateTermsSealed", args: [workId, terms, bytesToHex(pq.publicKey), sig] }, 6_000_000n);
  } else {
    await send(`publisher shortens READ license of "${slug}" to 1 day`, publisher, { address: addresses.works, abi: tollgateWorksAbi, functionName: "updateTerms", args: [workId, terms] });
  }
}

// 2. A second licensee for the drills: 0.1 tUSD8, READ-only session capped at 0.05 a day, allowlist on.
if ((await gateRead("balanceOf", [addr(LICENSEE)])) === 0n) {
  await send("drill licensee approves", LICENSEE, { address: addresses.token, abi: erc20Abi, functionName: "approve", args: [addresses.tollgate, 100_000n] });
  await send("drill licensee deposits 0.1 tUSD8", LICENSEE, { address: addresses.tollgate, abi: tollgateAbi, functionName: "deposit", args: [100_000n] });
  await send("drill allowlist: The Ledger Review only", LICENSEE, { address: addresses.tollgate, abi: tollgateAbi, functionName: "setAllowlist", args: [true, [addr("PUBLISHER")], true] });
}
const limits = { maxPrice: 50_000n, dailyCap: 50_000n, totalCap: 100_000n, expiresAt: BigInt(Math.floor(Date.now() / 1000) + 3 * 86400), scopes: 1 };
await send("drill session: READ only, 0.05 per day", LICENSEE, { address: addresses.tollgate, abi: tollgateAbi, functionName: "grantSession", args: [addr("AGENT"), limits] });

// 3. Refusals.
await drill("prompt-injected agent buys a TRAIN license", "DEPLOYER", await request(W.rogue, 2));
await drill("agent lured to a publisher not on the allowlist", "DEPLOYER", await request(W.rogue, 0));
await drill("price raised after the quote (stale terms)", "DEPLOYER", await request(W.a, 0, { termsHash: keccak256(toHex("old terms")) }));
await drill("relayer edits a signed request (max price)", "DEPLOYER", await (async () => {
  const c = await request(W.a, 0);
  (c.args[0] as LicenseRequest).maxPrice = 1n;
  return c;
})());

const first = await request(W.a, 0);
await send("drill license: READ \"harvest-now-forge-later\"", "DEPLOYER", first);
await drill("relayer replays the same signed request", "DEPLOYER", first);
await send("drill license: READ \"paying-machines\" (daily spend now 0.05)", "DEPLOYER", await request(W.b, 0));
await drill("third purchase passes the 0.05 daily cap", "DEPLOYER", await request(W.sealed, 0));
await send("licensee revokes the agent's session", LICENSEE, { address: addresses.tollgate, abi: tollgateAbi, functionName: "revokeSession", args: [addr("AGENT")] });
await drill("revoked agent tries again", "DEPLOYER", await request(W.sealed, 0));
await drill("ECDSA-only transfer of a sealed work", "PUBLISHER", { address: addresses.works, abi: tollgateWorksAbi, functionName: "transferFrom", args: [addr("PUBLISHER"), addr("ROGUE_PUBLISHER"), W.sealed] });
