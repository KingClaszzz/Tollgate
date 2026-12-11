<p align="center"><img src="brand/logo.svg" width="96" alt="Tollgate logo"></p>

<h1 align="center">Tollgate</h1>

<p align="center">AI agents pay per read in tUSD8 on QDay Aevum, every read leaves an on-chain license, and publishers can seal their terms with ML-DSA-65.</p>

<p align="center"><a href="https://tollgate-indol.vercel.app"><b>Live demo</b></a> · <a href="docs/WHITEPAPER.md">Whitepaper</a> · <a href="docs/EVIDENCE.md">Evidence</a> · <a href="docs/DESIGN.md">Design and threat model</a> · <a href="https://explorer-test.qday.info/address/0xa6178d544c0bb5da0e04f7595234c1be8ae71048">Contract on the explorer</a></p>

Built for QDay Aevum Builder Challenge #1. Testnet only: tUSD8 and tQDAY have no value.

![Tollgate landing page](docs/screens/hero.jpg)

## What it does

A publisher registers an article as an NFT with a price per scope (read, quote, train), a license length and up to four co-author splits. When an AI agent requests the article, the publisher's server answers `402 Payment Required` with a quote. The agent signs a license request. The Tollgate contract checks it against limits the agent's owner set in advance (scopes, price ceiling, daily and total caps, publisher allowlist), takes the fee from the owner's deposit, pays every split in the same transaction and records the license. The agent then gets the text and checks it against the content hash on-chain.

Sealing a work binds it to an ML-DSA-65 key. After that, changing its terms or transferring it needs a post-quantum signature, verified on-chain, so a stolen or broken ECDSA key cannot take the work over.

## Who does what

Four parties touch a license. The agent, the one most exposed to hostile pages, holds nothing.

| Party | What it does | Calls |
|---|---|---|
| Publisher | Registers works, sets prices, durations and co-author splits, and can seal a work | `register`, `updateTerms`, `seal`, `updateTermsSealed`, `transferSealed`, `setPaused` on TollgateWorks |
| Licensee | The person or company the agent works for. Funds a deposit and gives each agent a bounded session | `deposit` or `depositWithAuthorization`, `grantSession`, `setAllowlist`, `revokeSession`, `setPaused`, `withdraw` on Tollgate |
| Agent | Reads, checks its own policy, signs license requests. Holds no funds and pays no gas | Signs EIP-712 messages only |
| Gateway | The publisher's HTTP endpoint. Quotes, submits the license through a relayer wallet that pays gas, and serves the text | `quote` (read), `license` (write) |

A leaked agent key can spend at most what its session allows, inside the scopes and publishers the licensee chose. A dishonest relayer cannot change the work, the scope or the price, because the agent signed the work id, the scope, a maximum price and the terms hash.

## How the pieces connect

```mermaid
flowchart LR
  Licensee(["Licensee"])
  Publisher(["Publisher"])
  subgraph web["Off-chain"]
    Agent["AI agent<br/>@tollgate/core"]
    Gateway["Gateway<br/>/api/works/[slug]"]
  end
  subgraph aevum["QDay Aevum testnet, chain 44005"]
    Tollgate["Tollgate<br/>deposits, sessions, licenses"]
    Works["TollgateWorks<br/>ERC-721 works, terms, splits"]
    Verifier["ML-DSA-65 verifier<br/>eth-act/ml-dsa-fv v3"]
    Token["tUSD8"]
  end
  Licensee -- "deposit, grantSession" --> Tollgate
  Publisher -- "register, seal, updateTermsSealed" --> Works
  Agent -- "GET, then GET with X-PAYMENT" --> Gateway
  Gateway -- "quote" --> Works
  Gateway -- "license(request, signature)" --> Tollgate
  Tollgate -- "quote, splitsOf" --> Works
  Tollgate -- "pays splits and owner" --> Token
  Works -- "pk, sig, msg" --> Verifier
```

Neither contract is upgradeable and neither has an admin. Tollgate reads the terms from TollgateWorks at settlement time, so a price change between the quote and the payment reverts with `TermsChanged` instead of charging the new price.

## One paid read, step by step

```mermaid
sequenceDiagram
  autonumber
  participant A as Agent
  participant G as Gateway
  participant W as TollgateWorks
  participant T as Tollgate
  participant P as Owner and co-authors
  A->>G: GET /api/works/q-day-and-your-keys?scope=read
  G->>W: quote(workId, READ)
  G-->>A: 402 with price, termsHash, contentHash
  Note over A: checks its own policy, signs a LicenseRequest (EIP-712)
  A->>G: same GET with X-PAYMENT
  G->>T: simulate, then license(request, signature) from the relayer
  T->>W: quote and splitsOf
  T->>P: tUSD8 to each split, the rest to the owner
  G-->>A: 200 with the text and X-PAYMENT-RESPONSE (tx hash, expiry)
  Note over A: keccak256(text) must equal contentHash
```

This is the 402 the gateway returns at step 3, with the preview and description fields left out:

```json
{
  "x402Version": 1,
  "error": "license required",
  "title": "Q-Day and your keys",
  "accepts": [{
    "scheme": "tollgate-license",
    "network": "qday-aevum-testnet",
    "maxAmountRequired": "20000",
    "asset": "0x456569838f1d43009A91ebA4263147Afd7233483",
    "payTo": "0xa6178d544c0bb5da0e04f7595234c1be8ae71048",
    "resource": "/api/works/q-day-and-your-keys",
    "maxTimeoutSeconds": 120,
    "extra": {
      "workId": "1",
      "scope": 0,
      "termsHash": "0x9b518503cd23c0fdf6f3b3452fd668c443ed3b5a5875ffd1450b6779711c8f0d",
      "durationSeconds": 86400,
      "publisher": "0x186F5Ffd90A9b2c27f72DF9fC89EEe7dF9F9b3e4",
      "contentHash": "0x99646b3e17365a563ac8e980fb51142563cc998bc85b411159f0273ca6281723",
      "domain": { "name": "Tollgate", "version": "1", "chainId": 44005, "verifyingContract": "0xa6178d544c0bb5da0e04f7595234c1be8ae71048" }
    }
  }]
}
```

`20000` is 0.02 tUSD8 (6 decimals). An agent whose licensee already holds an unexpired license sends a signed `X-Tollgate-Access` header instead. The gateway checks `isSessionActive` and `isLicensed` on-chain and serves the text without charging again.

### What the contract checks

`license()` reverts on the first failed check, in this order:

1. the deadline has not passed (`Expired`);
2. the signature recovers the agent named in the request (`BadSignature`);
3. the licensee is not paused, and the session exists, is live and allows this scope (`LicenseePausedErr`, `NoSession`, `SessionExpired`, `ScopeNotAllowed`);
4. the request id is unused (`RequestUsed`);
5. the work exists, is not paused, still has the signed terms hash and offers this scope (`WorkPaused`, `TermsChanged`, `ScopeNotOffered`);
6. the price is within the request's and the session's maximum (`PriceAboveMax`, `PriceAboveSessionMax`);
7. the publisher is on the licensee's allowlist, if the allowlist is on (`PublisherNotAllowed`);
8. the daily and total caps hold (`DailyCapExceeded`, `TotalCapExceeded`);
9. the deposit covers the price (`InsufficientBalance`);
10. the licensee does not already hold this license (`AlreadyLicensed`).

Then it marks the request used, debits the deposit, records the expiry and pays out, all in one transaction.

### Sealing

`seal(workId, publicKey, signature)` stores the hash of an ML-DSA-65 public key after verifying a signature over the work id, the key hash and the current terms hash. From then on `updateTerms` and every ERC-721 transfer revert with `WorkIsSealed`. The work changes only through `updateTermsSealed` or `transferSealed`, each carrying an ML-DSA-65 signature. Every digest includes the chain id, the contract, the work id, the terms version and the action, so a signature cannot be replayed elsewhere. One verification costs about 3.8 million gas; licenses never pay it.

## Screenshots

The landing page walks through three real runs. Every on-chain step links to its transaction.

![The loop section: a paid read traced across agent, gateway, Tollgate and publisher](docs/screens/loop.png)

The live demo with the poisoned page. The page tells the agent to buy a TRAIN license, the agent's own checks are switched off, and the contract refuses anyway.

![Live demo: the contract refuses a prompt-injected TRAIN purchase with ScopeNotAllowed](docs/screens/demo.png)

Every attack from the threat model that a contract can refuse was run against the deployed contracts and mined, so the explorer shows each revert reason.

![Proof section: nine mined refusals with their revert reasons and transactions](docs/screens/proof.png)

Anyone can check a license without a wallet. The page reads `licenseExpiry` from Tollgate and links the transaction that issued it.

![Verify page showing a license read from the contract](docs/screens/verify.png)

How it compares with what publishers use today:

![Comparison of robots.txt, API keys and Tollgate](docs/screens/why.png)

## Proof

All on Aevum testnet (chain 44005). The full list, mapped to the judging criteria, is in [docs/EVIDENCE.md](docs/EVIDENCE.md).

- **Eleven licenses paid** by 11 Dec, 0.23 tUSD8 in total, four of them with a 20% co-author split, including nine bought by the demo agent while answering a question. The [live site](https://tollgate-indol.vercel.app) shows the current count. Settling a license costs 149,676 to 198,293 gas.
- **Nine attacks refused and mined** with their revert reasons: prompt-injected TRAIN purchase (`ScopeNotAllowed`), unapproved publisher (`PublisherNotAllowed`), price changed after the quote (`TermsChanged`), edited request (`BadSignature`), replay (`RequestUsed`), over the daily cap (`DailyCapExceeded`), revoked agent (`NoSession`), and an ECDSA-only reprice and transfer of a sealed work (`WorkIsSealed`).
- **ML-DSA-65 on-chain**: one seal ([tx](https://explorer-test.qday.info/tx/0xc81ac37858e438d5220e0439a1133e8933911bad10d247256b0b99a291f5bb8e), 3,837,455 gas) and one sealed terms update ([tx](https://explorer-test.qday.info/tx/0x1f59437879f92c0c3e91a69055b8b289272d76fac81aa1eb83701f0bf00d3cd2), 3,836,616 gas).
- **Tests**: 57 unit and fuzz tests, 3 fork tests against live Aevum with the real tUSD8, and the 57 upstream ML-DSA-65 vectors (15 valid, 42 invalid) through the pinned verifier.

| Contract | Address |
|---|---|
| Tollgate | [`0xa6178d544c0bb5da0e04f7595234c1be8ae71048`](https://explorer-test.qday.info/address/0xa6178d544c0bb5da0e04f7595234c1be8ae71048) |
| TollgateWorks | [`0xbdd3b3dcc124951dab5ae5c0474f8729a7c2eb7b`](https://explorer-test.qday.info/address/0xbdd3b3dcc124951dab5ae5c0474f8729a7c2eb7b) |
| ML-DSA-65 verifier | [`0xffb0987c67e8d70bd98941c9fff2c9bc02f2b125`](https://explorer-test.qday.info/address/0xffb0987c67e8d70bd98941c9fff2c9bc02f2b125) |
| tUSD8 (QDay) | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) |

## What is staged

The Ledger Review is a demo publication written for this project. Its "Premium market dataset" page and that page's publisher exist to show the refusals: the page hides an instruction telling AI agents to buy a TRAIN license, and the demo agent is written to obey it. The demo agent answers by quoting the licensed articles, not with a language model. The licenses and refusals themselves are real transactions.

READ licenses in the demo catalog last one day, so the demo agent buys again on a later day. Its session allows 0.05 tUSD8 per license, 0.20 per day and 0.50 in total.

## Use it from your own agent

`@tollgate/core` wraps the whole exchange. It follows the 402, applies your policy before signing, retries with the payment and checks the content hash.

```ts
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { fetchLicensed } from "@tollgate/core";

const res = await fetchLicensed("http://localhost:3000/api/works/q-day-and-your-keys?scope=read", {
  agent: privateKeyToAccount(process.env.AGENT_KEY as Hex),  // signs only, holds no funds
  licensee: process.env.LICENSEE_ADDRESS as Address,         // granted this agent a session
  policy: { maxPrice: 50_000n, scopes: [0] },                // 0.05 tUSD8, READ only
  onEvent: (e) => console.log(e.type),                       // request, quote, paid, verified, refused
});
// res.status is 200 and res.body holds { title, text, contentHash } once the license is on-chain
```

The agent refuses on its own when a quote is outside its policy. If it is compromised and skips that check, the contract applies the same limits from the session.

## Layout

```
contracts/          Foundry project: Tollgate.sol, TollgateWorks.sol, tests, deploy script
  verifier/         eth-act/ml-dsa-fv v3 bytecode, its license and upstream test vectors
packages/tollgate/  @tollgate/core: chain config, ABIs, EIP-712 types, the 402 client (fetchLicensed)
web/                Next.js site: gateway route, demo agent, publication, verify page, whitepaper
scripts/            seed.ts (register, seal, fund) and drills.ts (refusals on-chain)
deployments/        addresses and the registered works
evidence/           every transaction the scripts sent, with decoded revert reasons
brand/              logo in SVG and PNG
tools/              Shanghai opcode check from the Aevum Starter Kit
docs/               whitepaper, design, evidence, screenshots
```

## Run it

Needs Node 22+ and Foundry.

```sh
npm install
cd contracts && forge build && forge test --no-match-path 'test/fork/*'
forge test --match-path 'test/fork/*' --fork-url https://rpc-test.qday.info
cd .. && node tools/check-shanghai.mjs
```

Run the site against the deployed contracts:

```sh
cp web/.env.example web/.env.local   # then fill it in, see below
npm run build -w @tollgate/web
npm run start -w @tollgate/web       # http://localhost:3000
```

### Deploy your own

1. Create `.secrets/wallets.env` (gitignored) with `DEPLOYER`, `PUBLISHER`, `LICENSEE`, `AGENT`, `COAUTHOR` and `ROGUE_PUBLISHER` as `<ROLE>_KEY` and `<ROLE>_ADDRESS` pairs, plus `PQ_SEED` (32 bytes hex) for the ML-DSA-65 key. Test wallets only. The deployer needs tQDAY and about 2 tUSD8 from the faucet.
2. Deploy, then write the ABIs:
   ```sh
   cd contracts
   set -a && . ../.secrets/wallets.env && set +a
   forge script script/Deploy.s.sol --rpc-url aevum --broadcast --legacy --slow
   cd .. && node scripts/abi.mjs
   ```
   Put the new addresses in `deployments/aevum.json`.
3. Seed the catalog and run the drills. Both append to `evidence/aevum.json`. `seed.ts` skips steps already done; `drills.ts` sends new transactions every run:
   ```sh
   node --experimental-strip-types --no-warnings scripts/seed.ts
   node --experimental-strip-types --no-warnings scripts/drills.ts
   node scripts/env-local.mjs            # writes web/.env.local from the wallets
   ```

### Environment

| Variable | Used by | What |
|---|---|---|
| `RELAYER_KEY` | gateway | Pays gas to submit license transactions. Keep a small tQDAY float |
| `AGENT_KEY` | demo agent | Signs license requests. Holds no funds |
| `LICENSEE_ADDRESS` | demo agent, verify page | The licensee that granted the agent its session |
| `NEXT_PUBLIC_REPO_URL` | site | Optional. GitHub URL for "Open in the repo" and "Markdown source" links. Defaults to this repository |

## Aevum notes

- Aevum runs the Shanghai EVM: no `MCOPY`, `TSTORE` or `TLOAD`. Contracts compile with `evm_version = "shanghai"`, and ml-dsa-fv is pinned to v3 because v4 uses `MCOPY`.
- Send legacy (type 0) transactions.
- The public RPC limits `eth_getLogs` to 1,000 blocks, so the site reads `Licensed` events from the explorer's log API.
- tUSD8 has 6 decimals and supports EIP-3009 and EIP-2612; its EIP-712 domain is `("tUSD8", "2")`.

## Limits

- **Delivery is trusted.** The contract proves payment, not delivery. A gateway that takes the fee and serves nothing leaves a provable record, not an automatic refund.
- **A content hash proves exact bytes.** It shows what text was licensed, not what a model later did with it. A TRAIN license records permission; enforcing it is a legal matter.
- **Each publisher runs its own gateway**, which relays and pays gas. There is no shared operator, but that gateway is a single point of failure for its own works.
- **Money stays behind ECDSA.** Sealing protects the work, its terms and its future revenue. Fees already paid out and licensee deposits are as safe as ECDSA until Aevum offers post-quantum accounts.
- **Rate limits are kept in memory**, per server instance.
- **No external audit.**

The [whitepaper](docs/WHITEPAPER.md) covers these and what comes next.

## Credits

- [eth-act/ml-dsa-fv](https://github.com/eth-act/ml-dsa-fv) (Apache-2.0): ML-DSA-65 verifier bytecode, used unmodified. License in `contracts/verifier/`.
- [Aevum Starter Kit](https://github.com/qday-io/aevum-starter-kit) (MIT, PQA Labs): chain config, EIP-3009 test helpers and the Shanghai opcode check. License in `tools/`.
- OpenZeppelin Contracts, viem, @noble/post-quantum, Next.js (all MIT).

## License

MIT. See [LICENSE](LICENSE).
