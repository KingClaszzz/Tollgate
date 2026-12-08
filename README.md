# Tollgate

AI agents pay per read in tUSD8 on QDay Aevum, every read leaves an on-chain license, and publishers can seal their terms with ML-DSA-65.

Built for QDay Aevum Builder Challenge #1. Testnet only.

## What it does

A publisher registers an article as an NFT with a price per scope (read, quote, train), a license length and up to four co-author splits. When an AI agent requests the article, the publisher's server answers `402 Payment Required` with a quote. The agent signs a license request. The Tollgate contract checks it against limits the agent's owner set in advance (scopes, price ceiling, daily and total caps, publisher allowlist), takes the fee from the owner's deposit, pays every split in the same transaction and records the license. The agent then gets the text and checks it against the content hash on-chain.

Sealing a work binds it to an ML-DSA-65 key. After that, changing its terms or transferring it needs a post-quantum signature, verified on-chain, so a stolen or broken ECDSA key cannot take the work over.

The [whitepaper](docs/WHITEPAPER.md) explains the design and its limits. [DESIGN.md](docs/DESIGN.md) has the state machines and the threat model.

## Proof

All on Aevum testnet (chain 44005). The full list, mapped to the judging criteria, is in [docs/EVIDENCE.md](docs/EVIDENCE.md).

- **Five licenses paid**, 0.11 tUSD8 in total, two of them with a 20% co-author split, including three bought by the demo agent while answering a question.
- **Nine attacks refused and mined** with their revert reasons: prompt-injected TRAIN purchase (`ScopeNotAllowed`), unapproved publisher (`PublisherNotAllowed`), price changed after the quote (`TermsChanged`), edited request (`BadSignature`), replay (`RequestUsed`), over the daily cap (`DailyCapExceeded`), revoked agent (`NoSession`), and an ECDSA-only reprice and transfer of a sealed work (`WorkIsSealed`).
- **ML-DSA-65 on-chain**: one seal ([tx](https://explorer-test.qday.info/tx/0xc81ac37858e438d5220e0439a1133e8933911bad10d247256b0b99a291f5bb8e), 3,837,455 gas) and one sealed terms update ([tx](https://explorer-test.qday.info/tx/0x1f59437879f92c0c3e91a69055b8b289272d76fac81aa1eb83701f0bf00d3cd2)).
- **Tests**: 57 unit and fuzz tests, 3 fork tests against live Aevum with the real tUSD8, and the 57 upstream ML-DSA-65 vectors through the pinned verifier.

| Contract | Address |
|---|---|
| Tollgate | [`0xa6178d544c0bb5da0e04f7595234c1be8ae71048`](https://explorer-test.qday.info/address/0xa6178d544c0bb5da0e04f7595234c1be8ae71048) |
| TollgateWorks | [`0xbdd3b3dcc124951dab5ae5c0474f8729a7c2eb7b`](https://explorer-test.qday.info/address/0xbdd3b3dcc124951dab5ae5c0474f8729a7c2eb7b) |
| ML-DSA-65 verifier | [`0xffb0987c67e8d70bd98941c9fff2c9bc02f2b125`](https://explorer-test.qday.info/address/0xffb0987c67e8d70bd98941c9fff2c9bc02f2b125) |
| tUSD8 (QDay) | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) |

## What is staged

The Ledger Review is a demo publication written for this project. Its "Premium market dataset" page and that page's publisher exist to show the refusals: the page hides an instruction telling AI agents to buy a TRAIN license, and the demo agent is written to obey it. The demo agent answers by quoting the licensed articles, not with a language model. The licenses and refusals themselves are real transactions.

## Layout

```
contracts/          Foundry project: Tollgate.sol, TollgateWorks.sol, tests, deploy script
  verifier/         eth-act/ml-dsa-fv v3 bytecode, its license and upstream test vectors
packages/tollgate/  @tollgate/core: chain config, ABIs, EIP-712 types, the 402 client (fetchLicensed)
web/                Next.js site: gateway route, demo agent, publication, verify page, whitepaper
scripts/            seed.ts (register, seal, fund) and drills.ts (refusals on-chain)
deployments/        addresses and the registered works
evidence/           every transaction the scripts sent, with decoded revert reasons
tools/              Shanghai opcode check from the Aevum Starter Kit
docs/               whitepaper, design, evidence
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
| `NEXT_PUBLIC_REPO_URL` | site | GitHub URL for "Open in the repo" and "Markdown source" links |

## Aevum notes

- Aevum runs the Shanghai EVM: no `MCOPY`, `TSTORE` or `TLOAD`. Contracts compile with `evm_version = "shanghai"`, and ml-dsa-fv is pinned to v3 because v4 uses `MCOPY`.
- Send legacy (type 0) transactions.
- The public RPC limits `eth_getLogs` to 1,000 blocks, so the site reads `Licensed` events from the explorer's log API.
- tUSD8 has 6 decimals and supports EIP-3009 and EIP-2612; its EIP-712 domain is `("tUSD8", "2")`.

## Credits

- [eth-act/ml-dsa-fv](https://github.com/eth-act/ml-dsa-fv) (Apache-2.0): ML-DSA-65 verifier bytecode, used unmodified. License in `contracts/verifier/`.
- [Aevum Starter Kit](https://github.com/qday-io/aevum-starter-kit) (MIT, PQA Labs): chain config, EIP-3009 test helpers and the Shanghai opcode check. License in `tools/`.
- OpenZeppelin Contracts, viem, @noble/post-quantum, Next.js (all MIT).

## License

MIT. See [LICENSE](LICENSE).
