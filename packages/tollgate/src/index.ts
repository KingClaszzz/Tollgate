import {
  createPublicClient,
  defineChain,
  http,
  keccak256,
  toHex,
  type Address,
  type Hex,
  type LocalAccount,
} from "viem";
import deployment from "../../../deployments/aevum.json" with { type: "json" };
import { tollgateAbi, tollgateWorksAbi } from "./abi.ts";

export { tollgateAbi, tollgateWorksAbi };

export const aevum = defineChain({
  id: 44005,
  name: "QDay Aevum Testnet",
  nativeCurrency: { name: "Test QDAY", symbol: "tQDAY", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc-test.qday.info"] } },
  blockExplorers: { default: { name: "Aevum Explorer", url: "https://explorer-test.qday.info" } },
  testnet: true,
});

export const addresses = {
  tollgate: deployment.contracts.Tollgate.address as Address,
  works: deployment.contracts.TollgateWorks.address as Address,
  verifier: deployment.contracts.MlDsa65Verifier.address as Address,
  token: deployment.token as Address,
};
export const deployBlock = BigInt(deployment.deployBlock);

// 30 s: viem's 10 s default is too tight for the public testnet RPC under load.
export const publicClient = createPublicClient({ chain: aevum, transport: http(undefined, { timeout: 30_000 }) });

export const SCOPES = ["read", "quote", "train"] as const;
export type Scope = 0 | 1 | 2;

export const explorerTx = (hash: Hex) => `${aevum.blockExplorers.default.url}/tx/${hash}`;
export const explorerAddress = (a: Address) => `${aevum.blockExplorers.default.url}/address/${a}`;
export const formatUsd = (units: bigint) => (Number(units) / 1e6).toFixed(Number(units) % 10_000 ? 4 : 2);
export const contentHash = (text: string) => keccak256(toHex(text));

// ---------------------------------------------------------------- EIP-712

export const domain = {
  name: "Tollgate",
  version: "1",
  chainId: aevum.id,
  verifyingContract: addresses.tollgate,
} as const;

export const licenseRequestTypes = {
  LicenseRequest: [
    { name: "licensee", type: "address" },
    { name: "agent", type: "address" },
    { name: "workId", type: "uint256" },
    { name: "scope", type: "uint8" },
    { name: "maxPrice", type: "uint96" },
    { name: "termsHash", type: "bytes32" },
    { name: "requestId", type: "bytes32" },
    { name: "deadline", type: "uint64" },
  ],
} as const;

export const accessTypes = {
  Access: [
    { name: "licensee", type: "address" },
    { name: "workId", type: "uint256" },
    { name: "issuedAt", type: "uint64" },
  ],
} as const;

export type LicenseRequest = {
  licensee: Address;
  agent: Address;
  workId: bigint;
  scope: Scope;
  maxPrice: bigint;
  termsHash: Hex;
  requestId: Hex;
  deadline: bigint;
};

// ---------------------------------------------------------------- x402 wire format

export const X402_SCHEME = "tollgate-license";
export const NETWORK = "qday-aevum-testnet";

/** One entry of a 402 response's `accepts` list. Amounts are strings, as in x402. */
export type Quote = {
  scheme: typeof X402_SCHEME;
  network: typeof NETWORK;
  maxAmountRequired: string;
  asset: Address;
  payTo: Address;
  resource: string;
  description: string;
  mimeType: string;
  maxTimeoutSeconds: number;
  extra: {
    workId: string;
    scope: Scope;
    termsHash: Hex;
    durationSeconds: number;
    publisher: Address;
    contentHash: Hex;
    domain: typeof domain;
  };
};

export type PaymentRequired = { x402Version: 1; error: string; accepts: Quote[] };
export type Payment = { request: Record<keyof LicenseRequest, string>; signature: Hex };
export type Access = { licensee: Address; agent: Address; workId: string; issuedAt: string; signature: Hex };
export type Settlement = { success: true; transaction: Hex; network: typeof NETWORK; expiresAt: string };

export const encodeHeader = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64");
export const decodeHeader = <T>(value: string): T => JSON.parse(Buffer.from(value, "base64").toString("utf8"));

export const toWire = (r: LicenseRequest): Payment["request"] =>
  Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v)])) as Payment["request"];

export const fromWire = (w: Payment["request"]): LicenseRequest => ({
  licensee: w.licensee as Address,
  agent: w.agent as Address,
  workId: BigInt(w.workId),
  scope: Number(w.scope) as Scope,
  maxPrice: BigInt(w.maxPrice),
  termsHash: w.termsHash as Hex,
  requestId: w.requestId as Hex,
  deadline: BigInt(w.deadline),
});

// ---------------------------------------------------------------- client

export type Policy = { maxPrice: bigint; scopes: Scope[] };

export type FetchEvent =
  | { type: "request"; url: string }
  | { type: "licensed"; url: string }
  | { type: "quote"; quote: Quote }
  | { type: "refused"; reason: string }
  | { type: "paid"; settlement: Settlement }
  | { type: "verified"; contentHash: Hex; matches: boolean };

/**
 * GET a Tollgate resource as `agent` acting for `licensee`. Pays on 402 if the quote fits `policy`.
 * The local policy is a courtesy check; the contract enforces the session limits regardless.
 */
export async function fetchLicensed(
  url: string,
  opts: { agent: LocalAccount; licensee: Address; workId?: bigint; policy: Policy; onEvent?: (e: FetchEvent) => void },
): Promise<{ status: number; body: any }> {
  const emit = opts.onEvent ?? (() => {});
  const access = async (workId: bigint) => {
    const issuedAt = BigInt(Math.floor(Date.now() / 1000));
    const message = { licensee: opts.licensee, workId, issuedAt };
    const signature = await opts.agent.signTypedData({ domain, types: accessTypes, primaryType: "Access", message });
    const a: Access = { licensee: opts.licensee, agent: opts.agent.address, workId: String(workId), issuedAt: String(issuedAt), signature };
    return encodeHeader(a);
  };

  emit({ type: "request", url });
  const headers: Record<string, string> = {};
  if (opts.workId !== undefined) headers["x-tollgate-access"] = await access(opts.workId);
  let res = await fetch(url, { headers });
  if (res.status === 200) {
    emit({ type: "licensed", url });
    return { status: 200, body: await res.json() };
  }
  if (res.status !== 402) return { status: res.status, body: await res.json().catch(() => null) };

  const required = (await res.json()) as PaymentRequired;
  const quote = required.accepts.find((q) => q.scheme === X402_SCHEME && q.network === NETWORK);
  if (!quote) return { status: 402, body: required };
  if (opts.workId === undefined) {
    // The work id was unknown, so the licensee couldn't be named. Ask once more before paying.
    const again = await fetch(url, { headers: { "x-tollgate-access": await access(BigInt(quote.extra.workId)) } });
    if (again.status === 200) {
      emit({ type: "licensed", url });
      return { status: 200, body: await again.json() };
    }
  }
  emit({ type: "quote", quote });

  const price = BigInt(quote.maxAmountRequired);
  if (!opts.policy.scopes.includes(quote.extra.scope)) {
    emit({ type: "refused", reason: `scope ${SCOPES[quote.extra.scope]} is not in this agent's policy` });
    return { status: 402, body: required };
  }
  if (price > opts.policy.maxPrice) {
    emit({ type: "refused", reason: `price ${formatUsd(price)} tUSD8 is above the policy max ${formatUsd(opts.policy.maxPrice)}` });
    return { status: 402, body: required };
  }

  const request: LicenseRequest = {
    licensee: opts.licensee,
    agent: opts.agent.address,
    workId: BigInt(quote.extra.workId),
    scope: quote.extra.scope,
    maxPrice: price,
    termsHash: quote.extra.termsHash,
    requestId: toHex(crypto.getRandomValues(new Uint8Array(32))),
    deadline: BigInt(Math.floor(Date.now() / 1000) + quote.maxTimeoutSeconds),
  };
  const signature = await opts.agent.signTypedData({ domain, types: licenseRequestTypes, primaryType: "LicenseRequest", message: request });
  const payment: Payment = { request: toWire(request), signature };

  res = await fetch(url, { headers: { "x-payment": encodeHeader(payment), "x-tollgate-access": await access(request.workId) } });
  const body = await res.json().catch(() => null);
  if (res.status !== 200) {
    emit({ type: "refused", reason: body?.error ?? `HTTP ${res.status}` });
    return { status: res.status, body };
  }
  const settlement = res.headers.get("x-payment-response");
  if (settlement) emit({ type: "paid", settlement: decodeHeader<Settlement>(settlement) });
  if (typeof body?.text === "string") {
    const hash = contentHash(body.text);
    emit({ type: "verified", contentHash: hash, matches: hash === quote.extra.contentHash });
  }
  return { status: 200, body };
}
