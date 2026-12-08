import Link from "next/link";
import { addresses, explorerAddress, explorerTx, formatUsd, publicClient, SCOPES, tollgateWorksAbi } from "@tollgate/core";
import { licenses, works } from "@/lib/server";
import { snippet } from "@/lib/source";
import evidence from "../../evidence/aevum.json";
import catalog from "@/content/catalog.json";
import Stream from "./ui/Stream";
import Block from "./ui/Block";
import Loop, { type Txs } from "./ui/Loop";
import Code, { type Tab } from "./ui/Code";

export const revalidate = 10;

const repo = process.env.NEXT_PUBLIC_REPO_URL ?? "https://github.com/KingClaszzz/Tollgate";
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const gas = (n: number) => n.toLocaleString("en-US");
const find = (label: string) => evidence.find((e) => e.label.startsWith(label))!;

const refusals = evidence.filter((e) => e.status === "reverted");
const sealGas = Number(find("seal ").gasUsed);
const reads = catalog.map((c) => Number(c.price[0]));
const readPrices = `${formatUsd(BigInt(Math.min(...reads)))}–${formatUsd(BigInt(Math.max(...reads)))}`;

// Sentences from the publication feed the hero stream.
const streamLines = works
  .filter((w) => w.trusted)
  .flatMap((w) => w.text.split("\n").slice(3).join(" ").split(/(?<=\.)\s+/))
  .filter((s) => s.length > 40 && s.length < 160 && !s.startsWith("#"));

const code: Tab[] = [
  ["Settle a license", "contracts/src/Tollgate.sol", "function license(", "The order is the policy: signature, session, price, spend, record, pay. Any failed check reverts the whole call, so nothing is half paid."],
  ["Session limits", "contracts/src/Tollgate.sol", "function _checkSession(", "The licensee sets these with grantSession. The agent signs requests but cannot change its own limits or withdraw."],
  ["Caps and allowlist", "contracts/src/Tollgate.sol", "function _spend(", "The daily counter resets by day number, so no keeper has to call anything at midnight."],
  ["Seal", "contracts/src/TollgateWorks.sol", "function seal(", "The seal signs the current terms hash, so a seal cannot be replayed onto other terms, another work or another chain."],
  ["Sealed update", "contracts/src/TollgateWorks.sol", "function updateTermsSealed(", "Anyone may submit this. The authority is the ML-DSA-65 signature, not msg.sender."],
  ["Transfer guard", "contracts/src/TollgateWorks.sol", "function _update(", "Every ERC-721 transfer path runs through _update, so one check covers transferFrom and safeTransferFrom."],
  ["Gateway", "web/app/api/works/[slug]/route.ts", "async function settle(", "The gateway simulates before it sends. A refusal costs nobody gas and the revert name goes back to the agent."],
].map(([name, file, start, why]) => {
  const s = snippet(file, start);
  return { ...s, name, why, href: `${repo}/blob/main/${file}#L${s.line}` };
});

const threats = [
  ["A prompt-injected agent tries to buy a TRAIN license", "The session's scope mask leaves TRAIN out, and every request carries a max price", "Nothing beyond the session's caps"],
  ["Someone registers a fake work and lures the agent to it", "Publisher allowlist, per-license ceiling and daily cap", "With the allowlist off, at most the daily cap per day"],
  ["The agent's key is stolen", "Caps, expiry, revokeSession and pause. Agents can never withdraw", "Spending up to the caps until revoked"],
  ["The publisher raises the price after the quote", "The agent signs the terms hash; a new version no longer matches", "None"],
  ["The gateway replays or edits a signed request", "EIP-712 over every field and a single-use request id", "None"],
  ["The gateway takes payment and serves the wrong text", "The license is recorded, re-reads are free, and the content hash on-chain makes a bad delivery provable", "Delivery itself is off-chain"],
  ["The publisher's ECDSA key is stolen or broken", "On a sealed work, terms changes and transfers need ML-DSA-65; ECDSA can only pause", "Revenue already in the ECDSA wallet"],
  ["A bug in the ML-DSA verifier", "Formally verified upstream code, 57 upstream vectors run on Shanghai rules, bytecode hash pinned at deploy", "Third-party code"],
  ["Spam drains the gateway's gas", "Rate limits, simulation before send, one fixed call", "Gas up to the rate limit"],
];

const faq = [
  ["Why not just block AI crawlers?", "Blocking earns nothing, and the agents that respect robots.txt are the ones that would pay. Tollgate gives them a price to accept instead of a wall."],
  ["Does the agent need gas or a wallet?", "No. It holds a signing key with no funds. The gateway relays the signed request and pays the gas; the licensee's deposit pays the publisher."],
  ["What stops the gateway from cheating?", "It cannot change a signed request, replay it, or charge more than the max price the agent signed. It can fail to deliver, but the license still exists, re-reads are free, and the content hash shows what should have been served."],
  ["Why ML-DSA-65 on works but ECDSA on accounts?", "Aevum accounts are ECDSA today. What a publisher keeps for years is the work and its terms, so those can be moved to a post-quantum key now. Deposits follow when Aevum ships post-quantum accounts."],
  ["Is any of this real money?", "No. It runs on Aevum testnet with tUSD8, a test stablecoin. The rogue dataset page and its publisher are staged to show the refusals."],
  ["How much does a license cost to settle?", `Under 200,000 gas, paid by the gateway, including every split payout. Sealing a work is a one-time ${gas(sealGas)} gas.`],
];

export default async function Home() {
  const [events, sealed] = await Promise.all([
    licenses(),
    Promise.all(works.map((w) => publicClient.readContract({ address: addresses.works, abi: tollgateWorksAbi, functionName: "isSealed", args: [w.workId] }))),
  ]);
  const paid = events.reduce((sum, e) => sum + e.price, 0n);
  const licenseGas = events.map((e) => e.gasUsed);
  const title = (id: bigint) => works.find((w) => w.workId === id)?.title ?? `Work #${id}`;
  const txs: Txs = {
    latest: explorerTx(events[0]?.tx ?? find("drill license:").hash as `0x${string}`),
    scope: explorerTx(find("refused: prompt-injected").hash as `0x${string}`),
    publisher: explorerTx(find("refused: agent lured").hash as `0x${string}`),
    seal: explorerTx(find("seal ").hash as `0x${string}`),
    ecdsaUpdate: explorerTx(find("refused: ECDSA-only terms").hash as `0x${string}`),
    ecdsaTransfer: explorerTx(find("refused: ECDSA-only transfer").hash as `0x${string}`),
    sealedUpdate: explorerTx(find("ML-DSA-65 signed terms update").hash as `0x${string}`),
  };

  return (
    <>
      <section className="hero">
        <Stream lines={streamLines} />
        <div className="veil" />
        <div className="wrap">
          <span className="chip"><span className="live" />Running on QDay Aevum testnet</span>
          <h1>Every AI read, paid and on the record.</h1>
          <p className="lede">
            Tollgate answers AI agents with HTTP 402 and a price. The agent pays in tUSD8 inside limits its owner signed,
            every co-author is paid in the same transaction, and the license stays on Aevum for anyone to check.
          </p>
          <div className="actions">
            <Link href="/demo" className="btn">Run the agent</Link>
            <a href="#loop" className="btn line">See how a read is paid</a>
          </div>
        </div>
      </section>

      <div className="wrap">
        <div className="ticker">
          <div><b><Block /></b><span>Aevum block, live</span></div>
          <div><b>{events.length}</b><span>Licenses issued</span></div>
          <div><b>{formatUsd(paid)}</b><span>tUSD8 paid to publishers</span></div>
          <div><b className="refused">{refusals.length}</b><span>Refusals mined</span></div>
          <div><b className="sealed">{sealed.filter(Boolean).length} of {works.length}</b><span>Works sealed with ML-DSA-65</span></div>
        </div>
      </div>

      <section className="band first wrap" id="loop">
        <div className="head">
          <h2>Follow one read through the gate.</h2>
          <p className="lede">Three runs against the contracts on Aevum. Pick one and step through it. Every on-chain step links to its transaction.</p>
        </div>
        <Loop txs={txs} />
      </section>

      <section className="band wrap light" id="why">
        <div className="head">
          <h2>robots.txt asks. Tollgate charges.</h2>
          <p className="lede">Publishers can block AI agents or sign one-off deals with a few large labs. Neither pays them when an agent reads one article.</p>
        </div>
        <div className="scroll compare">
          <table className="stack">
            <thead><tr><th></th><th>robots.txt</th><th>API key and paywall</th><th>Tollgate</th></tr></thead>
            <tbody>
              <tr><td>An agent can pay for one read</td><td data-l="robots.txt">No</td><td data-l="API key and paywall">After someone signs up and adds a card</td><td data-l="Tollgate">Yes, from a 402 and one signature</td></tr>
              <tr><td>Proof that a read was paid</td><td data-l="robots.txt">None</td><td data-l="API key and paywall">The publisher&apos;s database</td><td data-l="Tollgate">A Licensed event anyone can query</td></tr>
              <tr><td>Limits on a hijacked agent</td><td data-l="robots.txt">None</td><td data-l="API key and paywall">The card limit</td><td data-l="Tollgate">Scope, price, daily and total caps, allowlist, set by its owner on-chain</td></tr>
              <tr><td>Co-authors paid</td><td data-l="robots.txt">No</td><td data-l="API key and paywall">When someone runs payouts</td><td data-l="Tollgate">In the same transaction</td></tr>
              <tr><td>Terms survive a broken ECDSA key</td><td data-l="robots.txt">No</td><td data-l="API key and paywall">No</td><td data-l="Tollgate">Yes, once sealed with ML-DSA-65</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="band wrap light" id="who">
        <h2>Three people touch every license.</h2>
        <div className="who">
          <div>
            <h3>Publishers</h3>
            <p className="mute">Register a work once and let agents pay per read.</p>
            <ul><li>A price and license length per scope: read, quote, train</li><li>Up to four co-authors, paid in the same transaction</li><li>Terms and ownership sealed with ML-DSA-65</li></ul>
            <p><Link href="/news">Open the publication</Link></p>
          </div>
          <div>
            <h3>Agent owners</h3>
            <p className="mute">Deposit once and give each agent a session it cannot exceed.</p>
            <ul><li>Scopes, a price ceiling, daily and total caps, an expiry</li><li>An optional publisher allowlist</li><li>Revoke, pause or withdraw at any time</li></ul>
            <p><Link href="/demo">Watch an agent work</Link></p>
          </div>
          <div>
            <h3>Anyone checking</h3>
            <p className="mute">Ask the contract whether an address holds a license. No wallet needed.</p>
            <ul><li>Who holds it, for which work and scope</li><li>Which terms version it was bought under</li><li>When it expires</li></ul>
            <p><Link href="/verify">Verify a license</Link></p>
          </div>
        </div>
      </section>

      <section className="band wrap" id="proof">
        <div className="head">
          <h2>Every refusal is a transaction you can open.</h2>
          <p className="lede">Before the demo we ran each attack from the threat model that a contract can refuse against the deployed contracts, and let the refusals be mined so the explorer shows their revert reasons.</p>
        </div>
        <div className="proof">
          <div>
            <div className="big">{refusals.length}</div>
            <p className="lede" style={{ marginTop: 12 }}>attacks refused by the contracts and mined on Aevum.</p>
            <div className="figs">
              {events.length > 0 && <div><b className="num">{gas(Math.min(...licenseGas))}–{gas(Math.max(...licenseGas))}</b><span>gas to settle a license</span></div>}
              <div><b className="num sealed">{gas(sealGas)}</b><span>gas to verify one ML-DSA-65 seal</span></div>
              <div><b className="num paid">{readPrices}</b><span>tUSD8 per read in the demo catalog</span></div>
            </div>
          </div>
          <div className="scroll">
            <table className="refusals">
              <thead><tr><th>Revert</th><th>What we tried</th><th>Tx</th></tr></thead>
              <tbody>
                {refusals.map((r) => (
                  <tr key={r.hash}>
                    <td><code>{r.reason}</code></td>
                    <td className="mute">{r.label.replace(/^refused: /, "")}</td>
                    <td><a href={explorerTx(r.hash as `0x${string}`)} className="mono">{r.hash.slice(0, 8)}</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <h3 style={{ marginTop: 80 }}>Recent licenses</h3>
        <div className="scroll" style={{ marginTop: 16 }}>
          <table>
            <thead><tr><th>Work</th><th>Scope</th><th>Licensee</th><th>Paid</th><th>Valid until</th><th>Tx</th></tr></thead>
            <tbody>
              {events.slice(0, 6).map((e) => (
                <tr key={e.tx}>
                  <td>{title(e.workId)}</td>
                  <td>{SCOPES[e.scope]}</td>
                  <td className="mono">{short(e.licensee)}</td>
                  <td className="num">{formatUsd(e.price)} tUSD8</td>
                  <td className="num">{e.expiresAt === 2n ** 64n - 1n ? "perpetual" : new Date(Number(e.expiresAt) * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC</td>
                  <td><a href={explorerTx(e.tx)} className="mono">{e.tx.slice(0, 8)}</a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="band wrap" id="code">
        <div className="head">
          <h2>The checks, as they are written.</h2>
          <p className="lede">Read from the repository when this page is built, not copied by hand.</p>
        </div>
        <Code tabs={code} />
      </section>

      <section className="band wrap light grey" id="tested">
        <h2>Tested before it touched the testnet.</h2>
        <div className="tests">
          <div><b>57</b><p>Unit and fuzz tests: sessions, caps, replays, signatures, splits, sealing, and rescuing a work after its ECDSA key leaks.</p></div>
          <div><b>3</b><p>Fork tests against live Aevum, paying with the real tUSD8 through both the agent path and the gasless EIP-3009 path.</p></div>
          <div><b>57</b><p>Upstream ML-DSA-65 vectors, 15 valid and 42 invalid, run through the pinned verifier under Shanghai rules.</p></div>
          <div><b>0</b><p>Cancun-only opcodes (MCOPY, TSTORE, TLOAD) in the compiled contracts. Aevum runs Shanghai, so the verifier is pinned to v3; v4 uses MCOPY.</p></div>
        </div>
      </section>

      <section className="band wrap light grey" id="contracts">
        <h2>What it runs on.</h2>
        <div className="scroll" style={{ marginTop: 48 }}>
          <table>
            <thead><tr><th>Contract</th><th>What it does</th><th>Address</th></tr></thead>
            <tbody>
              <tr><td>Tollgate</td><td className="mute">Deposits, agent sessions, licenses, payouts</td><td><a className="mono" href={explorerAddress(addresses.tollgate)}>{addresses.tollgate}</a></td></tr>
              <tr><td>TollgateWorks</td><td className="mute">Works as ERC-721, terms, splits, ML-DSA-65 sealing</td><td><a className="mono" href={explorerAddress(addresses.works)}>{addresses.works}</a></td></tr>
              <tr><td>ML-DSA-65 verifier</td><td className="mute">eth-act/ml-dsa-fv v3 bytecode, hash pinned at deploy</td><td><a className="mono" href={explorerAddress(addresses.verifier)}>{addresses.verifier}</a></td></tr>
              <tr><td>tUSD8</td><td className="mute">QDay&apos;s test stablecoin, EIP-3009 and EIP-2612</td><td><a className="mono" href={explorerAddress(addresses.token)}>{addresses.token}</a></td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="band wrap light" id="safety">
        <div className="head">
          <h2>What an attacker can try, and what stops it.</h2>
          <p className="lede">The full threat model, with thirteen cases, is in the <a href={`${repo}/blob/main/docs/DESIGN.md`}>design doc</a>.</p>
        </div>
        <div className="scroll" style={{ marginTop: 48 }}>
          <table className="stack">
            <thead><tr><th>If</th><th>What stops it</th><th>What is left</th></tr></thead>
            <tbody>
              {threats.map(([risk, stop, left]) => (
                <tr key={risk}><td>{risk}</td><td className="mute" data-l="What stops it">{stop}</td><td className="mute" data-l="What is left">{left}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="band wrap light" id="roadmap">
        <h2>Where it stands.</h2>
        <div className="road">
          <div><h3 className="paid">Now</h3><div><p>Working on Aevum testnet.</p><ul><li>Two contracts and a pinned ML-DSA-65 verifier</li><li>A gateway that speaks HTTP 402, and an agent that pays it</li><li>A demo publication with five works, one of them sealed</li></ul></div></div>
          <div><h3>Next</h3><div><p>Hand the controls to licensees.</p><ul><li>A wallet console to grant, cap and revoke sessions</li><li>An MCP tool so any agent can pay a Tollgate page</li><li>A plugin that puts a gateway in front of an existing blog</li></ul></div></div>
          <div><h3 className="mute">Later</h3><div><p>Post-quantum all the way down.</p><ul><li>Deposits and sessions on ML-DSA accounts once Aevum supports them</li><li>Mainnet tUSD8, after an external audit</li></ul></div></div>
        </div>
      </section>

      <section className="band wrap light" id="faq">
        <h2>Common questions.</h2>
        <div className="faq">
          {faq.map(([q, a]) => (
            <details key={q}><summary>{q}</summary><p>{a}</p></details>
          ))}
        </div>
      </section>

      <section className="band wrap closing">
        <h2>Send an agent to read something.</h2>
        <p className="lede" style={{ marginTop: 0 }}>It asks a research question, pays for three articles on Aevum, and cites them. It takes under a minute.</p>
        <div className="actions" style={{ marginTop: 0 }}>
          <Link href="/demo" className="btn">Run the agent</Link>
          <a href="/whitepaper" className="btn line">Read the whitepaper</a>
        </div>
      </section>
    </>
  );
}
