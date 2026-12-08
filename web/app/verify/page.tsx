import { isAddress, type Address } from "viem";
import { addresses, explorerTx, publicClient, SCOPES, tollgateAbi } from "@tollgate/core";
import { licenses, works } from "@/lib/server";

export const dynamic = "force-dynamic";

export default async function Verify({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const q = await searchParams;
  const licensee = q.licensee?.trim() ?? process.env.LICENSEE_ADDRESS ?? "";
  const work = works.find((w) => w.slug === q.work) ?? works[0];
  const scope = Math.max(0, SCOPES.indexOf((q.scope ?? "read") as (typeof SCOPES)[number]));
  const asked = q.licensee !== undefined;

  let result: { expiresAt: bigint; tx?: string } | null = null;
  if (asked && isAddress(licensee)) {
    const [expiresAt, events] = await Promise.all([
      publicClient.readContract({ address: addresses.tollgate, abi: tollgateAbi, functionName: "licenseExpiry", args: [licensee as Address, work.workId, scope] }),
      licenses(),
    ]);
    const last = events.find((e) => e.licensee.toLowerCase() === licensee.toLowerCase() && e.workId === work.workId && e.scope === scope);
    result = { expiresAt, tx: last?.tx };
  }
  const now = BigInt(Math.floor(Date.now() / 1000));

  return (
    <div className="wrap page" style={{ maxWidth: 820 }}>
      <h2>Verify a license</h2>
      <p className="mute">Reads <code>licenseExpiry(licensee, workId, scope)</code> from the Tollgate contract. No wallet needed.</p>
      <form className="panel" style={{ display: "grid", gap: 16, marginTop: 24 }}>
        <label>Licensee address<input name="licensee" defaultValue={licensee} placeholder="0x…" required /></label>
        <label>Work
          <select name="work" defaultValue={work.slug}>
            {works.map((w) => <option key={w.slug} value={w.slug}>#{w.workId.toString()} {w.title}</option>)}
          </select>
        </label>
        <label>Scope
          <select name="scope" defaultValue={SCOPES[scope]}>{SCOPES.map((s) => <option key={s}>{s}</option>)}</select>
        </label>
        <button className="btn" type="submit">Check on-chain</button>
      </form>
      {asked && !isAddress(licensee) && <p className="refused">That is not an address.</p>}
      {result && (
        <div className="panel" style={{ marginTop: 16 }}>
          {result.expiresAt > now ? (
            <h3 className="paid">Licensed{result.expiresAt === 2n ** 64n - 1n ? ", perpetual" : ` until ${new Date(Number(result.expiresAt) * 1000).toUTCString()}`}</h3>
          ) : (
            <h3 className="refused">{result.expiresAt === 0n ? "No license" : "License expired"}</h3>
          )}
          <p>{SCOPES[scope]} · &quot;{work.title}&quot; · <span className="mono">{licensee}</span></p>
          {result.tx && <p><a href={explorerTx(result.tx as `0x${string}`)}>License transaction ↗</a></p>}
        </div>
      )}
    </div>
  );
}
