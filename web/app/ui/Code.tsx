"use client";

import { useState } from "react";
import type { Snippet } from "@/lib/source";

export type Tab = Snippet & { name: string; why: string; href: string };

export default function Code({ tabs }: { tabs: Tab[] }) {
  const [i, setI] = useState(0);
  const t = tabs[i];
  return (
    <>
      <div className="tabs" role="tablist" aria-label="Source" style={{ marginTop: 40 }}>
        {tabs.map((tab, k) => (
          <button key={tab.name} role="tab" aria-selected={k === i} onClick={() => setI(k)}>{tab.name}</button>
        ))}
      </div>
      <div className="codebox" role="tabpanel">
        <div className="codebar">
          <span className="mono">{t.file}:{t.line}</span>
          <a href={t.href} className="btn line small">Open in the repo</a>
        </div>
        <pre key={t.name} style={{ "--start": t.line - 1 } as React.CSSProperties} dangerouslySetInnerHTML={{ __html: t.html }} />
        <p className="why">{t.why}</p>
      </div>
    </>
  );
}
