import { BaseError, ContractFunctionRevertedError, isAddress, isHex, verifyTypedData } from "viem";
import {
  accessTypes,
  addresses,
  decodeHeader,
  domain,
  encodeHeader,
  fromWire,
  NETWORK,
  publicClient,
  SCOPES,
  tollgateAbi,
  tollgateWorksAbi,
  X402_SCHEME,
  type Access,
  type Payment,
  type PaymentRequired,
  type Scope,
  type Settlement,
} from "@tollgate/core";
import { rateLimited, relayer, workBySlug, type Work } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
// Next to the Aevum RPC: from US regions its transaction calls time out.
export const preferredRegion = "sin1";

const MAX_HEADER = 4096;
const ACCESS_TTL = 60;

export async function GET(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const work = workBySlug((await params).slug);
  if (!work) return Response.json({ error: "no such work" }, { status: 404 });
  const scopeName = new URL(req.url).searchParams.get("scope") ?? "read";
  const scope = SCOPES.indexOf(scopeName as (typeof SCOPES)[number]) as Scope | -1;
  if (scope === -1) return Response.json({ error: "scope must be read, quote or train" }, { status: 400 });

  const ip = req.headers.get("x-vercel-forwarded-for") ?? req.headers.get("x-forwarded-for") ?? "local";
  if (rateLimited(`ip:${ip}`, 60, 60_000)) return Response.json({ error: "rate limited" }, { status: 429 });

  const access = await checkAccess(req.headers.get("x-tollgate-access"), work, scope);
  const paymentHeader = req.headers.get("x-payment");
  if (access === "licensed" && !paymentHeader) return deliver(work, scope);
  if (!paymentHeader) return paymentRequired(req, work, scope);
  return settle(paymentHeader, work, scope);
}

/** "licensed" if a fresh agent signature names a licensee that holds this license and an active session. */
async function checkAccess(header: string | null, work: Work, scope: Scope) {
  if (!header || header.length > MAX_HEADER) return "none";
  try {
    const a = decodeHeader<Access>(header);
    const issuedAt = BigInt(a.issuedAt);
    if (BigInt(a.workId) !== work.workId || Math.abs(Date.now() / 1000 - Number(issuedAt)) > ACCESS_TTL) return "none";
    if (!isAddress(a.licensee) || !isAddress(a.agent)) return "none";
    const signed = await verifyTypedData({
      address: a.agent,
      domain,
      types: accessTypes,
      primaryType: "Access",
      message: { licensee: a.licensee, workId: work.workId, issuedAt },
      signature: a.signature,
    });
    if (!signed) return "none";
    const [active, licensed] = await Promise.all([
      publicClient.readContract({ address: addresses.tollgate, abi: tollgateAbi, functionName: "isSessionActive", args: [a.licensee, a.agent] }),
      publicClient.readContract({ address: addresses.tollgate, abi: tollgateAbi, functionName: "isLicensed", args: [a.licensee, work.workId, scope] }),
    ]);
    return active && licensed ? "licensed" : "none";
  } catch {
    return "none";
  }
}

async function paymentRequired(req: Request, work: Work, scope: Scope) {
  const [price, duration, termsHash, publisher, paused] = await publicClient.readContract({
    address: addresses.works,
    abi: tollgateWorksAbi,
    functionName: "quote",
    args: [work.workId, scope],
  });
  if (price === 0n || paused) return Response.json({ error: `${SCOPES[scope]} is not offered for this work` }, { status: 403 });

  const body: PaymentRequired & { title: string; preview: string } = {
    x402Version: 1,
    error: "license required",
    title: work.title,
    preview: work.preview,
    accepts: [
      {
        scheme: X402_SCHEME,
        network: NETWORK,
        maxAmountRequired: price.toString(),
        asset: addresses.token,
        payTo: addresses.tollgate,
        resource: new URL(req.url).pathname + (scope ? `?scope=${SCOPES[scope]}` : ""),
        description: `${SCOPES[scope]} license for "${work.title}"`,
        mimeType: "application/json",
        maxTimeoutSeconds: 120,
        extra: {
          workId: work.workId.toString(),
          scope,
          termsHash,
          durationSeconds: duration,
          publisher,
          contentHash: work.contentHash,
          domain,
        },
      },
    ],
  };
  return Response.json(body, { status: 402 });
}

async function settle(header: string, work: Work, scope: Scope) {
  let payment: Payment;
  try {
    if (header.length > MAX_HEADER) throw new Error();
    payment = decodeHeader<Payment>(header);
    if (!isHex(payment.signature) || payment.signature.length !== 132) throw new Error();
  } catch {
    return Response.json({ error: "malformed X-PAYMENT header" }, { status: 400 });
  }
  const request = fromWire(payment.request);
  // The gateway only settles the resource it was asked for.
  if (request.workId !== work.workId || request.scope !== scope) {
    return Response.json({ error: "payment is for a different resource" }, { status: 400 });
  }
  if (rateLimited(`licensee:${request.licensee}`, 20, 60_000)) return Response.json({ error: "rate limited" }, { status: 429 });

  const wallet = relayer();
  try {
    const call = { address: addresses.tollgate, abi: tollgateAbi, functionName: "license", args: [request, payment.signature] } as const;
    await publicClient.simulateContract({ ...call, account: wallet.account }); // throws with the revert reason
    const hash = await wallet.writeContract({ ...call, type: "legacy" });
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    if (receipt.status !== "success") return Response.json({ error: "license transaction reverted", transaction: hash }, { status: 402 });
    const expiresAt = await publicClient.readContract({
      address: addresses.tollgate,
      abi: tollgateAbi,
      functionName: "licenseExpiry",
      args: [request.licensee, work.workId, scope],
    });
    const settlement: Settlement = { success: true, transaction: hash, network: NETWORK, expiresAt: expiresAt.toString() };
    return deliver(work, scope, { "x-payment-response": encodeHeader(settlement) });
  } catch (e) {
    return Response.json({ error: `refused by contract: ${revertName(e)}` }, { status: 402 });
  }
}

function deliver(work: Work, scope: Scope, headers: Record<string, string> = {}) {
  return Response.json(
    { title: work.title, text: work.text, workId: work.workId.toString(), scope: SCOPES[scope], contentHash: work.contentHash },
    { headers },
  );
}

function revertName(e: unknown) {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) return revert.data?.errorName ?? revert.shortMessage;
    return e.shortMessage;
  }
  return "unknown error";
}
