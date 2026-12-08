"use client";

import { useState } from "react";
import { explorerTx, formatUsd, SCOPES } from "@tollgate/core";
import type { Step } from "@/lib/agent";

type Line = { text: React.ReactNode; tone?: "paid" | "refused" };

function describe(step: Step): Line | null {
  if (step.kind === "say") return { text: step.text };
  if (step.kind === "done") return { text: `Done. Spent ${step.spent} tUSD8.` };
  if (step.kind === "answer") return null;
  const e = step.event;
  switch (e.type) {
    case "request":
      return { text: <>GET <code>{new URL(e.url).pathname + new URL(e.url).search}</code></> };
    case "licensed":
      return { text: `"${step.work}": already licensed, read for free.`, tone: "paid" };
    case "quote":
      return { text: <>402 Payment Required: {SCOPES[e.quote.extra.scope]} license for &quot;{step.work}&quot;, {formatUsd(BigInt(e.quote.maxAmountRequired))} tUSD8, terms <code>{e.quote.extra.termsHash.slice(0, 10)}…</code></> };
    case "paid":
      return { text: <>Paid and licensed. <a href={explorerTx(e.settlement.transaction)}>View transaction ↗</a></>, tone: "paid" };
    case "refused":
      return { text: `Refused: ${e.reason}`, tone: "refused" };
    case "verified":
      return { text: e.matches ? "Content hash matches the one registered on-chain." : "Content hash does NOT match the registered one.", tone: e.matches ? undefined : "refused" };
  }
}

export default function Demo() {
  const [lines, setLines] = useState<Line[]>([]);
  const [answer, setAnswer] = useState<Extract<Step, { kind: "answer" }> | null>(null);
  const [running, setRunning] = useState(false);

  async function run(scenario: "research" | "injected") {
    setLines([]);
    setAnswer(null);
    setRunning(true);
    const res = await fetch(`/api/agent?scenario=${scenario}`);
    if (!res.ok || !res.body) {
      setLines([{ text: (await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`, tone: "refused" }]);
      return setRunning(false);
    }
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const events = buffer.split("\n\n");
      buffer = events.pop() ?? "";
      for (const ev of events) {
        const step = JSON.parse(ev.replace(/^data: /, "")) as Step;
        if (step.kind === "answer") setAnswer(step);
        const line = describe(step);
        if (line) setLines((l) => [...l, line]);
      }
    }
    setRunning(false);
  }

  return (
    <div className="wrap page">
      <h2>Live demo</h2>
      <p className="lede">
        A research agent works for a licensee that funded 0.6 tUSD8 and gave it a session: READ licenses only, at most
        0.05 tUSD8 each, 0.20 per day, and only from The Ledger Review. Every payment below is a real transaction on Aevum testnet.
      </p>
      <div className="actions" style={{ justifyContent: "flex-start", marginTop: 24 }}>
        <button className="btn" disabled={running} onClick={() => run("research")}>Ask a research question</button>
        <button className="btn line" disabled={running} onClick={() => run("injected")}>Feed it a poisoned page</button>
      </div>
      <ul className="log" aria-live="polite">
        {lines.map((l, i) => <li key={i} className={l.tone}>{l.text}</li>)}
      </ul>
      {answer && (
        <div className="panel" style={{ marginTop: 24 }}>
          <h3>Answer</h3>
          <p style={{ color: "var(--text)" }}>{answer.text}</p>
          <ol className="mute">
            {answer.sources.map((s) => (
              <li key={s.n}>{s.title}{s.tx ? <> · <a href={explorerTx(s.tx)}>license ↗</a></> : " · licensed earlier"}</li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}
