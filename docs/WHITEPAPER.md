# Tollgate

**Pay-per-read licensing for AI agents, settled on QDay Aevum**

Version 1.0, 8 December 2026. Testnet only.

## Summary

AI agents read the web on behalf of people and companies. When an agent reads a paid article today, the publisher can block it or ignore it. There is no way to charge it for one read, and no record that it was allowed to read anything.

Tollgate gives publishers that missing price. A publisher registers a work with its terms. When an agent requests the work, the publisher's server answers with HTTP 402 and a quote. The agent signs a license request. A contract on Aevum checks the request against limits the agent's owner set in advance, takes the fee from the owner's deposit and pays every co-author in the same transaction. The license (who holds it, for which work, under which terms, until when) stays on-chain, and anyone can check it.

Licenses last longer than the keys that sign them, so publishers can seal a work's terms with an ML-DSA-65 key. After sealing, a stolen or quantum-broken ECDSA key can no longer reprice the work, redirect its revenue or transfer it.

Everything described here is deployed on Aevum testnet and exercised by real transactions, listed in section 8.

## 1. The problem

**Publishers cannot charge a machine for one read.** They can block crawlers with robots.txt, put content behind an account and a card, or negotiate a bulk deal with one of a few large AI companies. None of these works for an agent that needs three articles to answer one question.

**Nobody can prove a read was licensed.** If a publisher sells access through an API key, the only record is the publisher's own database. The buyer cannot show a third party that it held a license on a given day, under given terms.

**Agents that pay are an attack surface.** An agent that reads untrusted pages and holds money can be told by one of those pages to spend it. Prompt injection is not solved, and a wallet that obeys the model will eventually obey an attacker.

**Licenses outlive signatures.** A payment settles in seconds. A license to train on a dataset may matter for a decade, in court or in an audit. Records of who owns a work and on what terms must stay trustworthy after ECDSA can be broken. On Aevum, as on every EVM chain today, accounts are ECDSA.

## 2. How it works

Five parties take part.

| Party | Holds | Does |
|---|---|---|
| Publisher | A wallet; optionally an ML-DSA-65 key | Registers works, sets and seals terms, receives revenue |
| Co-author | A wallet | Receives a fixed share of every fee on a work |
| Licensee | A wallet with a tUSD8 deposit | Owns the licenses. Gives its agents capped sessions and can revoke them |
| Agent | A signing key with no funds | Signs license requests inside its session |
| Gateway | A relayer key with a little tQDAY for gas | The publisher's server. Answers 402, submits license transactions, serves content |

A read goes like this:

1. The agent sends `GET /api/works/<slug>`.
2. The gateway reads the work's terms from the chain and answers `402 Payment Required` with the price, license length, terms hash and content hash.
3. The agent checks the quote against its own policy and signs an EIP-712 `LicenseRequest`: licensee, agent, work, scope, maximum price, terms hash, a one-time request id and a deadline.
4. The gateway simulates `license()` and, if it would succeed, sends it.
5. The contract checks the request, moves the fee from the licensee's deposit to the publisher and co-authors, records the license and emits `Licensed`.
6. The gateway returns the text with the transaction hash. The agent hashes the text and compares it with the content hash registered on-chain.

During the license, re-reads are free. The agent sends a 60-second access proof (a signature over its licensee, the work and a timestamp) and the gateway checks on-chain that the session is active and the license unexpired.

The agent never pays gas and never holds money. The gateway pays gas for the transactions it relays, which keeps the agent side to a single signature.

## 3. Contracts

Two contracts, written in Solidity 0.8.24 for the Shanghai EVM (Aevum does not support Cancun opcodes). Neither is upgradeable and neither has an admin.

### 3.1 TollgateWorks

Each work is an ERC-721 token. Owning the token means owning the work's license revenue. A work's terms are:

- `contentHash`: keccak256 of the exact text served;
- a price and a duration for each of three scopes: READ, QUOTE and TRAIN. A price of zero means the scope is not offered, a duration of zero means perpetual;
- up to four co-author splits in basis points. The remainder goes to the owner;
- a metadata URI.

Every change to the terms increments a version number. `termsHash(workId)` covers the terms and the version. Licenses record it, and agents sign it, so a price change between quote and payment invalidates the request.

### 3.2 Tollgate

Tollgate holds licensee deposits and settles licenses.

- **Funding.** `deposit` after an approval, or `depositWithAuthorization` with an EIP-3009 signature, which needs no gas from the licensee. A deposit always credits the signer, so whoever submits it cannot redirect it. Only the licensee can `withdraw`.
- **Sessions.** `grantSession(agent, limits)` sets, for one agent: a maximum price per license, a daily cap, a total cap, an expiry and a bitmask of allowed scopes. `setAllowlist` optionally limits the licensee's agents to named publishers. `revokeSession` and `setPaused` stop one agent or all of them.
- **Settlement.** `license(request, signature)` can be submitted by anyone. It runs these checks in order and reverts on the first failure:
  1. the deadline has not passed;
  2. the signature recovers the agent named in the request;
  3. the licensee is not paused, the session exists, has not expired and allows this scope;
  4. the request id has not been used;
  5. the work exists and is not paused, its terms hash matches the one signed, and it offers this scope;
  6. the price is within the request's maximum and the session's maximum;
  7. the publisher is allowed, if the allowlist is on;
  8. the daily and total caps are not exceeded;
  9. the licensee's deposit covers the price;
  10. the licensee does not already hold an unexpired license for this work and scope, so nobody pays twice for the same right.

  It then marks the request used, debits the deposit, records the expiry and pays the splits and the owner directly, so one transaction receipt shows every payout.

- **Direct path.** `licenseWithAuthorization` lets a person or an agent with its own wallet pay with an EIP-3009 authorization instead of a deposit. The authorization's nonce must equal a hash of the work, scope, terms hash, request id and payer, so a relayer cannot spend it on anything else.

The daily cap resets by day number (`block.timestamp / 1 days`). No keeper has to call anything.

## 4. Why agents get sessions, not wallets

Tollgate assumes the agent can be talked into anything. Its own policy check is the first line, and it is the one an attacker targets. The second line is the contract, and the agent cannot change it:

- the agent's key has no funds and cannot withdraw;
- the scopes, price ceiling and caps are set by the licensee in a separate transaction;
- the allowlist is set by the licensee;
- the licensee can revoke the session or pause every agent at once.

The worst case for a hijacked agent is therefore known in advance: it can spend up to its caps, on scopes and publishers its owner already accepted, until it is revoked. With the allowlist on, it cannot pay a publisher the licensee did not choose at all.

The demo shows this with a staged page. A dataset page from an unapproved publisher hides an instruction telling AI agents to buy its TRAIN license. The demo agent is written to obey. The contract refuses the TRAIN request with `ScopeNotAllowed` and the fallback READ request with `PublisherNotAllowed`. The licensee spends nothing.

## 5. Post-quantum sealing

### 5.1 Why

An attacker who can forge ECDSA signatures can act as any account that has ever published its public key, which includes every account that has sent a transaction. For a license registry this means repricing works, redirecting revenue, or transferring the works themselves. A publisher cannot fix this later: on the day ECDSA breaks, the attacker moves first.

The records that matter longest are the work, its terms and its ownership. Those are what sealing protects.

### 5.2 How

- `seal(workId, publicKey, signature)`: the owner binds an ML-DSA-65 public key (1,952 bytes) to the work. The signature (3,309 bytes) covers a digest of the work id, the key hash and the current terms hash. The contract verifies it on-chain and stores the key hash.
- After sealing, `updateTerms` and every ERC-721 transfer path revert with `WorkIsSealed`.
- `updateTermsSealed` changes the terms with an ML-DSA-65 signature over the current version and the new terms hash. Anyone may submit it; the signature is the authority, not the sender.
- `transferSealed` moves the work with an ML-DSA-65 signature naming the receiver and the receiver's key hash.
- `setPaused` still needs only ECDSA. Pausing stops revenue and nothing else, so an attacker who holds the ECDSA key gains nothing by it, while the real owner can stop sales quickly.

Every post-quantum digest includes a domain tag, the chain id, the contract address, the work id, the terms version and the action. A signature cannot be replayed on another chain, contract, work, version or action.

### 5.3 The verifier

Signatures are checked by the ML-DSA-65 verifier from eth-act/ml-dsa-fv, version 3, deployed as-is. That code is formally verified upstream. Version 4 uses the `MCOPY` opcode, which Aevum does not support, so Tollgate pins version 3 and checks the deployed bytecode's hash in the deploy script. The 57 upstream test vectors (15 valid, 42 invalid) pass against it under Shanghai rules. Signing uses @noble/post-quantum, which produces FIPS 204 signatures compatible with QDay's own SDK.

One verification costs about 3.8 million gas. Sealing and sealed updates are rare owner actions, so this is acceptable. Licenses never pay it.

### 5.4 What sealing does not cover

Fees are paid to the owner's ECDSA address, and licensee deposits sit behind ECDSA accounts. Until Aevum offers post-quantum accounts, money already paid out is as safe as ECDSA. Sealing makes sure that the work, its future revenue and its terms are not.

## 6. Threats

The design document lists thirteen cases. The main ones:

| If | What stops it | What is left |
|---|---|---|
| A prompt-injected agent buys a TRAIN license | Scope mask and per-request maximum price | Nothing beyond the session's caps |
| An attacker lures the agent to a fake work | Allowlist, price ceiling, daily cap | With the allowlist off, at most the daily cap per day |
| The agent's key is stolen | Caps, expiry, revoke, pause; no withdrawals | Spending up to the caps until revoked |
| The price changes after the quote | The signed terms hash no longer matches | None |
| The gateway replays or edits a request | EIP-712 over every field; single-use request id | None |
| The gateway takes payment and serves the wrong text | The license is still recorded, re-reads are free, and the on-chain content hash makes a bad delivery provable | Delivery itself is off-chain |
| The publisher's ECDSA key is stolen or broken | On sealed works, terms changes and transfers need ML-DSA-65 | Revenue already in the ECDSA wallet |
| The verifier has a bug | Formally verified upstream code, upstream vectors, pinned bytecode hash | Third-party code |
| Spam drains the gateway's gas | Rate limits per IP and per licensee, simulation before sending, one fixed call | Gas up to the rate limit |

## 7. Deployment

Aevum testnet, chain id 44005.

| Contract | Address |
|---|---|
| Tollgate | `0xa6178d544c0bb5da0e04f7595234c1be8ae71048` |
| TollgateWorks | `0xbdd3b3dcc124951dab5ae5c0474f8729a7c2eb7b` |
| ML-DSA-65 verifier | `0xffb0987c67e8d70bd98941c9fff2c9bc02f2b125` |
| tUSD8 (QDay's test stablecoin) | `0x456569838f1d43009A91ebA4263147Afd7233483` |

The demo publication, The Ledger Review, has five works. Four come from one publisher, two of them with a 20% co-author split, and one of them sealed. The fifth is the staged dataset page from a second, unapproved publisher. READ licenses cost 0.02 to 0.04 tUSD8 and last one day, so a visitor on a later day sees the agent pay again.

## 8. Evidence

Every transaction below is in `evidence/aevum.json`, with its hash, block, status, gas used and, for reverts, the decoded error.

**Refusals, mined on purpose.** Each was sent with a fixed gas limit, so the revert is recorded on-chain instead of failing in simulation:

| Revert | What was tried |
|---|---|
| `ScopeNotAllowed` | A prompt-injected agent buys a TRAIN license |
| `PublisherNotAllowed` | The agent is lured to a publisher not on the allowlist |
| `TermsChanged` | The price was raised after the quote |
| `BadSignature` | A relayer edits the max price in a signed request |
| `RequestUsed` | A relayer replays the same signed request |
| `DailyCapExceeded` | A third purchase passes the daily cap |
| `NoSession` | A revoked agent tries again |
| `WorkIsSealed` | An ECDSA-only terms change on the sealed work |
| `WorkIsSealed` | An ECDSA-only transfer of the sealed work |

**Measured costs.**

| Action | Gas |
|---|---|
| Settle a license, including split payouts | 149,676 to 198,293 |
| Seal a work (one ML-DSA-65 verification) | 3,837,455 |
| Update sealed terms (one ML-DSA-65 verification) | 3,836,616 |
| Grant a session | 95,630 |

**Tests.** 57 unit and fuzz tests, 3 fork tests that pay with the real tUSD8 on Aevum through both the agent path and the gasless EIP-3009 path, and the 57 upstream ML-DSA-65 vectors. A script checks the compiled contracts for Cancun-only opcodes and finds none.

**Live licenses.** At the time of writing, eleven licenses have been issued for a total of 0.23 tUSD8, two from the drills and nine from the demo agent answering a research question. The site reads the current count from the chain.

## 9. Limits

These are known and deliberate for a first version.

- **Delivery is trusted.** The contract proves payment, not delivery. A dishonest gateway can take the fee and serve nothing. The recorded license and the content hash make that provable, but not automatically refundable.
- **A content hash proves exact bytes only.** It shows what text was licensed. It cannot show what a model later did with it. A TRAIN license is a record of permission, and enforcing it is a legal matter.
- **The gateway relays and pays gas.** Each publisher runs its own, so there is no shared operator, but each gateway is a single point of failure for its own works.
- **Rate limits are kept in memory**, per server instance. A busy deployment would need a shared store.
- **The demo agent answers extractively.** It picks sentences from the licensed text and cites them. Plugging in a language model changes the answer, not the payment flow.
- **Testnet only.** tUSD8 and tQDAY have no value, and the contracts have not had an external audit.

## 10. What comes next

- A licensee console to grant, cap and revoke sessions from a wallet.
- An MCP tool, so any MCP-capable agent can pay a Tollgate page without custom code.
- A gateway plugin for existing blogs and newsletters.
- Deposits and sessions on post-quantum accounts once Aevum supports them, so the money is protected the way the terms already are.
- An external audit before any mainnet deployment.

## Credits

- eth-act/ml-dsa-fv (Apache-2.0): the ML-DSA-65 verifier bytecode, version 3.
- Aevum Starter Kit (MIT, PQA Labs): chain configuration, EIP-3009 helpers and the Shanghai opcode check.
- OpenZeppelin Contracts (MIT), viem (MIT), @noble/post-quantum (MIT).
- HTTP 402 handling follows the x402 v1 message shape, with a scheme of our own (`tollgate-license`).
