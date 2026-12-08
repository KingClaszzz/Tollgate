# Tollgate: system design

Tollgate lets publishers charge AI agents for reading their work, in tUSD8 on QDay Aevum testnet. Each paid read leaves an on-chain license that anyone can check. A publisher can seal a work's terms with an ML-DSA-65 (post-quantum) key, so a stolen or broken ECDSA key cannot reprice the work, redirect its revenue or transfer it.

Status: design, written 6 Dec 2026, before any code. Section 11 lists what changed during the build.

## 1. Problem

- AI crawlers read paid and copyrighted content with no payment and no record of permission.
- Publishers have no way to charge a machine per read. They can only block it or sue.
- AI companies have no way to prove they held a license for a document they used.
- Agents that pay on their own are an attack surface: a prompt-injected page can tell an agent to buy things.
- Licenses last for years, while a payment settles in seconds. A record of who owns a work and on what terms has to stay trustworthy past the day quantum computers break ECDSA ("Q-Day"). QDay's chain accounts are still ECDSA today.

## 2. Actors

| Actor | Holds | Does |
|---|---|---|
| Publisher | ECDSA wallet. Optionally an ML-DSA-65 key. | Registers works, sets terms, seals terms, receives revenue. |
| Co-author | Wallet | Receives a fixed share of every license fee. |
| Licensee (operator) | ECDSA wallet with tUSD8 | Funds a balance, grants capped sessions to its agents, revokes them. Owns the licenses. |
| Agent | Session key (ECDSA, no funds) | Signs license requests within its session limits. |
| Gateway | Relayer key with a little tQDAY | Publisher's server. Answers HTTP 402, submits license transactions, serves content to licensees. |
| Verifier | Nothing | Anyone who checks whether a licensee holds a license for a work. |

## 3. Contracts

Solidity 0.8.24, `evm_version = "shanghai"` (Aevum has no Cancun opcodes). No upgradeability, no admin keys.

### 3.1 `TollgateWorks` (ERC-721)

Each work is an NFT. Holding it means owning the right to collect the work's license revenue.

```
struct Terms {
  bytes32 contentHash;      // keccak256 of the content served
  uint96[3] price;          // per scope, tUSD8 base units (6 decimals); 0 = scope not offered
  uint32[3] duration;       // per scope, seconds; 0 = perpetual
  Split[] splits;           // up to 4 fixed (recipient, bps); the rest goes to ownerOf(workId)
  string uri;               // metadata (title, canonical URL)
}
Scope: READ = 0, QUOTE = 1, TRAIN = 2
```

- `register(terms)`: mints to the caller, terms version 1.
- `updateTerms(workId, terms)`: owner only, unsealed works only. Increments the version.
- `seal(workId, pqPublicKey, pqSignature)`: owner only. The contract checks an ML-DSA-65 signature over `sealDigest(workId)` with the on-chain verifier, then stores `keccak256(pqPublicKey)`.
- `updateTermsSealed(workId, terms, pqPublicKey, pqSignature)`: needs an ML-DSA-65 signature over the new terms digest. The ECDSA owner alone cannot do this.
- `transferSealed(workId, to, pqPublicKey, pqSignature)`: the only way to move a sealed work. Plain `transferFrom` reverts for sealed works.
- `setPaused(workId, bool)`: owner, ECDSA. Pausing only stops new licenses, so an attacker holding the ECDSA key gains nothing by it.
- `termsHash(workId)`: EIP-712-style hash of the current terms and version. A license records this hash.

PQ digests are domain-separated with `"TOLLGATE/v1"`, the chain id, the contract address, the work id, the terms version and the action. A signature cannot be replayed on another chain, contract, work, version or action.

### 3.2 `Tollgate` (balances, sessions, licenses)

```
balance[licensee]                                  // tUSD8 held for the licensee
session[licensee][agent] = { maxPrice, dailyCap, totalCap, expiresAt, scopes (bitmask),
                             spentToday, day, spentTotal, revoked }
allowlistOn[licensee], publisherAllowed[licensee][publisher]
paused[licensee]                                   // stops every agent at once
expiry[keccak(licensee, workId, scope)]            // 0 = none, type(uint64).max = perpetual
usedRequest[licensee][requestId]
```

Funding:
- `deposit(amount)` (approve first) and `depositWithAuthorization(...)` (EIP-3009 `receiveWithAuthorization`, gasless). The deposit always credits the signer, so a relayer cannot redirect it.
- `withdraw(amount)`: licensee only, any time. An agent can never withdraw.

Sessions:
- `grantSession(agent, limits)`, `revokeSession(agent)`, `setPaused(bool)`, `setAllowlist(on, publishers[], allowed)`.

Licensing, agent path:
- `license(req, agentSig)`, where `req = LicenseRequest{licensee, agent, workId, scope, maxPrice, termsHash, requestId, deadline}` is EIP-712 signed by the agent. Anyone can submit it; normally the gateway does.
- Checks, in order: deadline; the signature recovers `req.agent`; licensee not paused; session active (not revoked, not expired, scope in mask); `requestId` unused; work exists and is not paused; `termsHash` equals the current one; price > 0; price ≤ `req.maxPrice` and ≤ session `maxPrice`; daily cap; total cap; publisher allowlisted (if the list is on); no unexpired license already held; balance ≥ price.
- Effects: mark the request used, update spend, debit the balance, set `expiry`, emit `Licensed`. Then transfer the splits and the remainder (push, so the receipt transaction shows every payout).

Licensing, direct path (a human or an agent with its own wallet):
- `licenseWithAuthorization(workId, scope, termsHash, requestId, from, validAfter, validBefore, v, r, s)`.
- The EIP-3009 nonce must equal `keccak256(this, workId, scope, termsHash, requestId, from)`. The signature then only works for that license; a relayer cannot reuse it for another work. The value is the current price.

Views: `licenseExpiry(licensee, workId, scope)`, `isLicensed(...)`, `sessionOf(...)`, `requestDigest(req)`.

## 4. State machines

**Work**
```
(none) --register--> Active --seal(PQ sig)--> Sealed
Active  --updateTerms (ECDSA)-------> Active   (version+1)
Sealed  --updateTermsSealed (PQ sig)-> Sealed  (version+1)
Active/Sealed <--setPaused--> Paused           (licensing refused while paused)
Sealed  --transferFrom--> REVERT;  --transferSealed (PQ sig)--> Sealed (new owner)
```

**Session** (licensee, agent)
```
(none) --grant--> Active --revoke--> Revoked
Active --time >= expiresAt--> Expired      (checked on use)
Active --spentTotal == totalCap--> Exhausted (checked on use)
Any --grant again--> Active (new limits, counters reset)
Licensee paused => every session refused until unpaused
```

**License** (licensee, work, scope)
```
None --license--> Valid(until t) --time--> Expired --license--> Valid(until t')
perpetual scope: None --license--> Valid(forever)
license while Valid => REVERT AlreadyLicensed (never pay twice for the same right)
```

**Request id**: Unused → Consumed. Each signed request can settle once.

## 5. HTTP flow (x402-style)

The gateway is a route on the publisher's site: `GET /api/works/:slug`.

1. The agent requests the work and sends `X-Tollgate-Licensee: <address>` plus an access proof (an agent signature over `Access{licensee, workId, issuedAt}`, valid for 60 s).
2. The gateway checks on-chain: is the agent's session active, and does the licensee hold an unexpired READ license? If yes, `200` with the content. No payment.
3. Otherwise `402 Payment Required` with an x402 v1 body:
   ```json
   {"x402Version":1,"error":"license required","accepts":[{
     "scheme":"tollgate-license","network":"qday-aevum-testnet",
     "maxAmountRequired":"20000","asset":"<tUSD8>","payTo":"<Tollgate>",
     "resource":"/api/works/ledger-q-day","maxTimeoutSeconds":120,
     "extra":{"workId":"3","scope":0,"termsHash":"0x…","durationSeconds":2592000,
              "eip712":{"name":"Tollgate","version":"1","chainId":44005,"verifyingContract":"0x…"}}}]}
   ```
4. The agent's client checks the quote against its own local policy (max price, allowed scopes), signs `LicenseRequest`, and retries with `X-PAYMENT: base64(json{request, signature})`.
5. The gateway validates the payload (size, fields, signature recovery), simulates `license()`, sends it, waits for the receipt, then returns `200` with the content and `X-PAYMENT-RESPONSE: base64(json{txHash, licenseId, expiresAt})`.
6. The agent checks `keccak256(content) == terms.contentHash`. A mismatch is provable misdelivery.

Gateway rules: it only ever calls `license` on the Tollgate address; it checks the request matches the resource requested; it rate-limits per IP and per licensee; it caps payload size; it simulates before sending; it never holds licensee funds.

## 6. The agent

- A CLI and a server-side route ("Run the demo agent" button) share one client library.
- Given a question, it fetches works, pays on 402 within its session, and answers with citations. Each citation carries the license transaction.
- The agent answers extractively, with citations, so the demo never depends on an LLM. An LLM-written answer is P2 and not built.
- Defence in depth: the client's own policy check happens first, the contract's checks come second. The contract is the one that matters, because a prompt-injected agent may skip its own checks.

## 7. Threat model

| # | Threat | What stops it | Residual risk |
|---|---|---|---|
| T1 | Prompt-injected agent tries to buy an expensive TRAIN license | Session scope mask excludes TRAIN; per-license `maxPrice` | None beyond the session's caps |
| T2 | Attacker registers a fake work and lures the agent to it | Publisher allowlist (if on); per-license and daily caps bound the loss | With the allowlist off, loss is at most `dailyCap` per day |
| T3 | Stolen agent session key | Caps, expiry, `revokeSession`, `setPaused`; agents cannot withdraw | Spend up to the caps until revoked |
| T4 | Publisher raises the price between quote and settlement | Agent signs `maxPrice` and `termsHash`; mismatch reverts | None |
| T5 | Gateway or relayer replays or edits a request | EIP-712 signature over every field; `requestId` single use; nonce-bound EIP-3009 | None |
| T6 | Gateway takes payment and serves nothing or wrong content | License is still recorded, so a re-fetch is free during the window; content hash on-chain makes misdelivery provable | Delivery is off-chain trust in the publisher |
| T7 | Stolen or quantum-broken publisher ECDSA key, sealed work | Terms changes and transfers need ML-DSA-65; ECDSA can only pause | Funds already paid to the ECDSA wallet are exposed (Aevum accounts are ECDSA until QDay's Phase 2) |
| T8 | Same, unsealed work | Nothing beyond ECDSA | This is why sealing exists |
| T9 | Cross-chain or cross-contract replay | EIP-712 domain and PQ digests bind chain id and contract | None |
| T10 | Reentrancy through the token | Checks-effects-interactions; `nonReentrant`; tUSD8 is a known token | None known |
| T11 | Paying twice for the same right | `AlreadyLicensed` revert; gateway checks before quoting | None |
| T12 | Verifier bytecode bug | eth-act/ml-dsa-fv v3 is formally verified (for Osaka), its upstream vectors are run on Shanghai rules, and the file hash is pinned | Third-party code. A rare-key `MCOPY` path fails closed |
| T13 | Gateway relayer drained by spam | Rate limits, simulation before send, only fixed calls, small tQDAY float | Gas griefing up to the rate limit |

## 8. Proof plan (what judges will see)

- Contract addresses with explorer links, and the exact commit deployed.
- `evidence/aevum.json`, written by the demo script with real transaction hashes:
  - happy path: deposit, grant, license (READ), free re-read, split payouts, seal, PQ terms update;
  - refusals sent on-chain with a fixed gas limit, so the revert is recorded:
    1. injected TRAIN purchase;
    2. non-allowlisted publisher;
    3. over the daily cap;
    4. replayed request;
    5. stale terms;
    6. revoked session;
    7. ECDSA-only terms change on a sealed work;
    8. plain transfer of a sealed work.
- Foundry unit and fuzz tests, fork tests against the real tUSD8, and the verifier's upstream test vectors.
- `docs/EVIDENCE.md` maps each judging criterion to a file or transaction.

## 9. Scope

- **P0** (must ship): both contracts and tests, deployed on Aevum. Gateway with 402. Agent CLI. Demo script and evidence. README.
- **P1**: ML-DSA sealing on-chain. Web consoles (publisher, licensee, verify). "Run the demo agent" button. Direct EIP-3009 path.
- **P2**: LLM-written answers, an MCP tool for the agent, ERC-8004 identity for licensees.

## 10. Credits

- Aevum Starter Kit (MIT, PQA Labs): chain config, EIP-3009 helpers, chunked log reader, Shanghai opcode check.
- eth-act/ml-dsa-fv (Apache-2.0): ML-DSA-65 verifier bytecode v3.
- OpenZeppelin Contracts (MIT). @noble/post-quantum (MIT) for ML-DSA-65 signing; compatible with QDay's `qday-pqc-sdk`.

## 11. Changes during the build

- READ licenses in the demo catalog last one day, not 30, so a visitor on a later day sees the agent pay again.
- The on-chain drills use a separate licensee (the deployer's address), so the demo licensee's daily cap stays free for the live agent.
- The site reads `Licensed` events through the explorer's log API, because the public RPC limits `eth_getLogs` to 1,000 blocks.
- The CLI agent was dropped; the web route and the core library cover the same flow.
