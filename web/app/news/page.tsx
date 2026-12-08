import Link from "next/link";
import { works } from "@/lib/server";

export default function News() {
  return (
    <div className="wrap page">
      <h2>The Ledger Review</h2>
      <p className="mute">A demo publication. People can read the previews here. AI agents get a 402 and a price at <code>/api/works/&lt;slug&gt;</code>.</p>
      <div className="list">
        {works.map((w) => (
          <Link key={w.slug} href={`/news/${w.slug}`} className="panel" style={{ textDecoration: "none" }}>
            <span className="tag">Work #{w.workId.toString()}{w.trusted ? "" : " · unverified publisher"}</span>
            <h3 style={{ marginTop: 8 }}>{w.title}</h3>
            <p>{w.preview.slice(0, 160)}…</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
