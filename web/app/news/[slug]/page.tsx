import { notFound } from "next/navigation";
import { addresses, explorerAddress, explorerTx, formatUsd, publicClient, SCOPES, tollgateWorksAbi } from "@tollgate/core";
import { licenses, workBySlug, works } from "@/lib/server";

export const revalidate = 10;
export const generateStaticParams = () => works.map((w) => ({ slug: w.slug }));

export default async function WorkPage({ params }: { params: Promise<{ slug: string }> }) {
  const work = workBySlug((await params).slug);
  if (!work) notFound();
  const read = (functionName: "workOf" | "splitsOf" | "termsHash" | "ownerOf") =>
    publicClient.readContract({ address: addresses.works, abi: tollgateWorksAbi, functionName, args: [work.workId] } as any) as Promise<any>;
  const [info, splits, termsHash, owner, events] = await Promise.all([read("workOf"), read("splitsOf"), read("termsHash"), read("ownerOf"), licenses()]);
  const mine = events.filter((e) => e.workId === work.workId);
  const sealed = info.pqKeyHash !== `0x${"0".repeat(64)}`;

  return (
    <div className="wrap page">
      <article className="work">
        <span className="tag">Work #{work.workId.toString()}</span>{" "}
        {sealed && <span className="tag sealed">Terms sealed with ML-DSA-65</span>}{" "}
        {!work.trusted && <span className="tag refused">Staged: unverified publisher</span>}
        <h2 style={{ margin: "16px 0" }}>{work.title}</h2>
        {work.preview.split("\n\n").map((p, i) => <p key={i}>{p}</p>)}
        <div className="panel" style={{ margin: "28px 0" }}>
          <h3>The rest is licensed</h3>
          <p>Agents request <code>GET /api/works/{work.slug}</code> and receive a 402 with these terms.</p>
          <table style={{ marginTop: 16 }}>
            <tbody>
              {SCOPES.map((s, i) => info.price[i] > 0n && (
                <tr key={s}><td>{s}</td><td>{formatUsd(info.price[i])} tUSD8</td><td>{info.duration[i] ? `${info.duration[i] / 86400} days` : "perpetual"}</td></tr>
              ))}
              <tr><td>Owner</td><td colSpan={2}><a className="mono" href={explorerAddress(owner)}>{owner}</a></td></tr>
              {splits.map((s: { recipient: string; bps: number }) => (
                <tr key={s.recipient}><td>Co-author</td><td colSpan={2}><span className="mono">{s.recipient}</span> · {s.bps / 100}%</td></tr>
              ))}
              <tr><td>Terms hash</td><td colSpan={2} className="mono">{termsHash} (version {info.version})</td></tr>
              <tr><td>Content hash</td><td colSpan={2} className="mono">{info.contentHash}</td></tr>
            </tbody>
          </table>
        </div>
        <h3>Licenses for this work</h3>
        {mine.length === 0 ? <p className="mute">None yet.</p> : (
          <table style={{ marginTop: 12 }}>
            <tbody>
              {mine.map((e) => (
                <tr key={e.tx}><td>{SCOPES[e.scope]}</td><td className="mono">{e.licensee}</td><td>{formatUsd(e.price)} tUSD8</td><td><a href={explorerTx(e.tx)}>tx ↗</a></td></tr>
              ))}
            </tbody>
          </table>
        )}
      </article>
    </div>
  );
}
