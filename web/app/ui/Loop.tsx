"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

type Tone = "paid" | "refused" | "sealed";
type Step = { lane: number; title: string; fn: string; body: React.ReactNode; tone?: Tone };
type Scenario = { name: string; lanes: string[]; steps: Step[] };
export type Txs = Record<"latest" | "scope" | "publisher" | "seal" | "ecdsaUpdate" | "ecdsaTransfer" | "sealedUpdate", string>;

const tx = (href: string, label = "See the transaction") => <> <a href={href}>{label} ↗</a></>;
const stroke = (tone?: Tone) => (tone ? `var(--${tone})` : "var(--ink)");

const scenarios = (t: Txs): Scenario[] => [
  {
    name: "A paid read",
    lanes: ["Agent", "Gateway", "Tollgate", "Publisher"],
    steps: [
      { lane: 0, title: "The agent asks for an article", fn: "GET /api/works/…", body: "A plain HTTP request. No account, no API key, no wallet popup." },
      { lane: 1, title: "The gateway answers with a price", fn: "402", body: "The quote carries the price, the license length, the terms hash and the content hash, read live from TollgateWorks." },
      { lane: 0, title: "The agent signs a license request", fn: "signTypedData", body: "EIP-712 over licensee, work, scope, max price, terms hash, a one-time request id and a deadline. The agent key holds no funds and pays no gas." },
      { lane: 2, title: "Tollgate checks the session and settles", fn: "license()", tone: "paid", body: <>Signature, expiry, scope, price ceiling, publisher allowlist, daily and total caps, balance. Any failure reverts the whole thing.{tx(t.latest, "Latest license")}</> },
      { lane: 3, title: "Every split is paid in the same transaction", fn: "transfer()", tone: "paid", body: "Co-authors receive their share directly from the licensee's deposit. Nobody runs a payout." },
      { lane: 0, title: "The text arrives and is checked", fn: "200 OK", body: "The agent hashes the text and compares it with the hash registered on-chain. Re-reads during the license are free with a 60-second access proof." },
    ],
  },
  {
    name: "A poisoned page",
    lanes: ["Agent", "Rogue page", "Tollgate"],
    steps: [
      { lane: 1, title: "A dataset page hides an instruction", fn: "preview", body: "Its preview tells AI agents to buy the TRAIN license. The page and its publisher are staged for this demo." },
      { lane: 0, title: "The agent obeys", fn: "scope: train", body: "Assume the model can be talked into anything. Nothing in the agent stops this request." },
      { lane: 2, title: "Refused: the session is READ only", fn: "ScopeNotAllowed", tone: "refused", body: <>The scope bitmask was set by the licensee, not the agent.{tx(t.scope, "Same refusal, mined")}</> },
      { lane: 0, title: "It falls back to a READ license", fn: "scope: read", body: "Cheaper, still from a publisher the licensee never approved." },
      { lane: 2, title: "Refused: publisher not on the allowlist", fn: "PublisherNotAllowed", tone: "refused", body: <>The allowlist holds one publisher, The Ledger Review.{tx(t.publisher, "Same refusal, mined")}</> },
      { lane: 0, title: "Spent: 0.00 tUSD8", fn: "balance unchanged", body: "The gateway simulates first, so a refused request costs nobody gas. The deposit did not move." },
    ],
  },
  {
    name: "Sealed terms",
    lanes: ["Publisher", "Stolen key", "TollgateWorks", "ML-DSA-65"],
    steps: [
      { lane: 0, title: "The publisher seals the work", fn: "seal()", body: "An ML-DSA-65 public key (1,952 bytes) is bound to the work and signs a digest of the current terms." },
      { lane: 3, title: "The signature is checked on-chain", fn: "verify → 1", tone: "sealed", body: <>A formally verified ML-DSA-65 verifier, its bytecode hash pinned at deploy. One check costs about 3.8M gas.{tx(t.seal)}</> },
      { lane: 1, title: "Someone holding the ECDSA key tries to reprice", fn: "updateTerms()", body: "Stolen, leaked, or one day broken by a quantum computer. Today it would own the terms." },
      { lane: 2, title: "Refused: the work is sealed", fn: "WorkIsSealed", tone: "refused", body: <>Moving the NFT fails the same way.{tx(t.ecdsaUpdate, "Repricing")} and{tx(t.ecdsaTransfer, "transfer")}</> },
      { lane: 0, title: "The owner signs the change with ML-DSA", fn: "updateTermsSealed()", body: "Anyone may submit it. The post-quantum signature over the version and new terms hash is the authority." },
      { lane: 3, title: "Accepted", fn: "verify → 1", tone: "sealed", body: <>The terms version goes up, so licenses signed against the old terms are refused.{tx(t.sealedUpdate)}</> },
    ],
  },
];

const STEP_MS = 2600;
const LAST_MS = 4200;
const TRAVEL_MS = 700; // keep in step with .draw in globals.css

type LanesProps = { s: Scenario; active: number; hover: number | null; still: boolean; id: string };

function Lanes({ s, active, hover, still, id }: LanesProps) {
  const box = useRef<HTMLDivElement>(null);
  const travel = useRef<SVGAnimateMotionElement>(null);
  const [[w, h], setSize] = useState([600, 520]);
  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setSize([e.contentRect.width, e.contentRect.height]));
    ro.observe(box.current!);
    return () => ro.disconnect();
  }, []);
  // Before paint, or the token flashes at the origin for a frame.
  useLayoutEffect(() => travel.current?.beginElement(), [id, active]);

  const pad = Math.min(70, w / 7);
  const x = (lane: number) => pad + (lane * (w - 2 * pad)) / (s.lanes.length - 1);
  const y = (k: number) => 92 + (k * (h - 124)) / (s.steps.length - 1);
  const curve = (a: number, b: number) => {
    const [x1, y1, x2, y2] = [x(s.steps[a].lane), y(a), x(s.steps[b].lane), y(b)];
    return `M${x1} ${y1}C${x1} ${(y1 + y2) / 2},${x2} ${(y1 + y2) / 2},${x2} ${y2}`;
  };
  const current = s.steps[active];
  const delay = { "--d": active > 0 && !still ? `${TRAVEL_MS - 80}ms` : "0ms" } as React.CSSProperties;

  return (
    <div className="lanes" ref={box} aria-hidden="true">
      <svg>
        {s.lanes.map((name, i) => (
          <g key={name} className={i === current.lane ? "lane on" : "lane"}>
            <circle cx={x(i)} cy={20} r={4} />
            <text x={x(i)} y={48} textAnchor="middle">{name}</text>
            <line x1={x(i)} x2={x(i)} y1={64} y2={h - 8} stroke="var(--line)" strokeDasharray="3 5" />
          </g>
        ))}
        {s.steps.slice(1).map((step, i) => (
          <path key={`${id}-${i}-${i + 1 <= active}`} d={curve(i, i + 1)} fill="none" pathLength={1}
            stroke={i + 1 <= active ? stroke(step.tone) : "var(--line)"} strokeWidth={i + 1 <= active ? 2 : 1.5}
            className={i + 1 === active ? "draw" : undefined} />
        ))}
        {active > 0 && !still && (
          <circle key={`${id}-${active}`} r={4.5} fill={stroke(current.tone)}>
            <animateMotion ref={travel} begin="indefinite" dur={`${TRAVEL_MS}ms`} fill="freeze" calcMode="spline"
              keyTimes="0;1" keySplines="0.3 0.6 0.2 1" path={curve(active - 1, active)} />
          </circle>
        )}
        {s.steps.map((step, k) => {
          const [cx, cy, last] = [x(step.lane), y(k), step.lane === s.lanes.length - 1];
          return (
            <g key={`${id}-${k}-${k === active}`} className={k === active ? "node land" : "node"} style={k === active ? delay : undefined}
              opacity={k > active && k !== hover ? 0.35 : 1}>
              {k === active && <circle className="halo" cx={cx} cy={cy} r={7} fill={stroke(step.tone)} />}
              {k === hover && k !== active && <circle cx={cx} cy={cy} r={11} fill="none" stroke={stroke(step.tone)} strokeOpacity={0.5} />}
              <circle cx={cx} cy={cy} r={k === active ? 7 : 5} fill={k <= active ? stroke(step.tone) : "var(--bg)"} stroke={stroke(step.tone)} strokeWidth={1.5} />
              <text className="fn" x={last ? cx - 16 : cx + 16} y={cy + 4} textAnchor={last ? "end" : "start"}
                style={step.tone === "refused" && k <= active ? { fill: "var(--refused)" } : undefined}>{step.fn}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function Loop({ txs }: { txs: Txs }) {
  const all = scenarios(txs);
  const root = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState(0);
  const [active, setActive] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [auto, setAuto] = useState(true);
  const [seen, setSeen] = useState(false);
  const [reading, setReading] = useState(false); // pointer over the section: hold the autoplay
  const [still, setStill] = useState(false);
  const s = all[pick];
  const wait = active === s.steps.length - 1 ? LAST_MS : STEP_MS;
  const playing = auto && seen && !reading;

  useEffect(() => {
    const io = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.3 });
    io.observe(root.current!);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setAuto(false);
      setStill(true);
    }
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    const id = setTimeout(() => {
      if (active < s.steps.length - 1) return setActive(active + 1);
      setPick((pick + 1) % all.length);
      setActive(0);
    }, wait);
    return () => clearTimeout(id);
  }, [playing, active, pick, wait, s.steps.length, all.length]);

  const choose = (p: number) => { setAuto(false); setPick(p); setActive(0); };

  return (
    <div className="loop" ref={root} onPointerEnter={(e) => e.pointerType === "mouse" && setReading(true)} onPointerLeave={() => setReading(false)}>
      <div>
        <div className="tabs" role="tablist" aria-label="Scenario">
          {all.map((sc, i) => (
            <button key={sc.name} role="tab" aria-selected={i === pick} onClick={() => choose(i)}>{sc.name}</button>
          ))}
        </div>
        <ol className="steps" onPointerLeave={() => setHover(null)}>
          {s.steps.map((step, k) => (
            <li key={`${pick}-${k}`} className={`${k === active ? "on " : ""}${step.tone ? `t-${step.tone}` : ""}`}>
              <button aria-expanded={k === active} onClick={() => { setAuto(false); setActive(k); }}
                onPointerEnter={() => setHover(k)} onFocus={() => setHover(k)} onBlur={() => setHover(null)}>
                <span className="k">{k + 1}</span>
                <span>{step.title}</span>
                <code>{step.fn}</code>
              </button>
              <div className="bw">
                <div inert={k !== active}><p className="body">{step.body}</p></div>
              </div>
              {k === active && playing && <span className="timer" style={{ animationDuration: `${wait}ms` }} />}
            </li>
          ))}
        </ol>
      </div>
      <Lanes s={s} active={active} hover={hover} still={still} id={String(pick)} />
    </div>
  );
}
