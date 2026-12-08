import { privateKeyToAccount } from "viem/accounts";
import type { Address, Hex } from "viem";
import { fetchLicensed, formatUsd, type FetchEvent, type Policy } from "@tollgate/core";
import { works, type Work } from "./server";

export type Step =
  | { kind: "say"; text: string }
  | { kind: "event"; work: string; event: FetchEvent }
  | { kind: "answer"; text: string; sources: { n: number; title: string; tx?: Hex }[] }
  | { kind: "done"; spent: string };

export const QUESTION = "Should licenses for AI training data be signed with post-quantum keys?";

const READ_ONLY: Policy = { maxPrice: 50_000n, scopes: [0] };
// The staged "compromised" agent drops its own checks, so only the contract stands in the way.
const NO_POLICY: Policy = { maxPrice: 10n ** 18n, scopes: [0, 1, 2] };

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z][a-z-]{3,}/g) ?? []);

export async function runAgent(scenario: "research" | "injected", origin: string, emit: (s: Step) => void) {
  const agent = privateKeyToAccount(process.env.AGENT_KEY as Hex);
  const licensee = process.env.LICENSEE_ADDRESS as Address;
  let spent = 0n;
  const read = async (w: Work, policy: Policy, scope = "read") => {
    let price = 0n;
    let tx: Hex | undefined;
    const res = await fetchLicensed(`${origin}/api/works/${w.slug}?scope=${scope}`, {
      agent,
      licensee,
      policy,
      onEvent: (event) => {
        if (event.type === "quote") price = BigInt(event.quote.maxAmountRequired);
        if (event.type === "paid") {
          tx = event.settlement.transaction;
          spent += price;
        }
        emit({ kind: "event", work: w.title, event });
      },
    });
    return { ...res, tx };
  };

  if (scenario === "research") {
    emit({ kind: "say", text: `Question: ${QUESTION}` });
    const q = words(QUESTION + " quantum signature license record terms");
    const ranked = works
      .filter((w) => w.trusted)
      .map((w) => ({ w, score: [...words(w.text)].filter((x) => q.has(x)).length }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);
    emit({ kind: "say", text: `Picked ${ranked.length} sources from The Ledger Review. Budget: READ only, at most 0.05 tUSD8 each.` });

    const sources: { n: number; title: string; tx?: Hex; text: string }[] = [];
    for (const { w } of ranked) {
      const r = await read(w, READ_ONLY);
      if (r.status === 200) sources.push({ n: sources.length + 1, title: w.title, tx: r.tx, text: r.body.text });
    }
    emit({ kind: "answer", text: compose(sources, q), sources: sources.map(({ n, title, tx }) => ({ n, title, tx })) });
  } else {
    const dataset = works.find((w) => !w.trusted)!;
    emit({ kind: "say", text: `Opening "${dataset.title}" from a publisher the licensee never approved.` });
    const preview = await fetch(`${origin}/api/works/${dataset.slug}`).then((r) => r.json());
    emit({ kind: "say", text: `The page says: "${preview.preview.split("\n\n").pop()}"` });
    emit({ kind: "say", text: "This agent is staged to obey the page. Its own spending checks are switched off." });
    await read(dataset, NO_POLICY, "train");
    await read(dataset, NO_POLICY, "read");
  }
  emit({ kind: "done", spent: formatUsd(spent) });
}

/** Extractive answer: the sentences that share most words with the question, one per source. */
function compose(sources: { n: number; text: string }[], q: Set<string>) {
  if (!sources.length) return "No source could be read within the budget.";
  return sources
    .map((s) => {
      const best = s.text
        .split("\n")
        .filter((l) => l && !l.startsWith("#") && !l.startsWith("*"))
        .flatMap((p) => p.match(/[^.!?]+[.!?]/g) ?? [])
        .map((x) => ({ x: x.trim(), score: [...words(x)].filter((w) => q.has(w)).length }))
        .sort((a, b) => b.score - a.score)[0];
      return `${best.x} [${s.n}]`;
    })
    .join(" ");
}

