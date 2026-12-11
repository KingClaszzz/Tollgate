# Evidence

Where to check each claim. Every transaction is on Aevum testnet (chain 44005) and listed with its hash, block, status, gas and decoded revert reason in [`evidence/aevum.json`](../evidence/aevum.json), which the seed and drill scripts write as they run.

Explorer: https://explorer-test.qday.info

## Contracts

| Contract | Address | Deploy tx |
|---|---|---|
| Tollgate | [`0xa6178d54…1048`](https://explorer-test.qday.info/address/0xa6178d544c0bb5da0e04f7595234c1be8ae71048) | [`0x2ae14d73…`](https://explorer-test.qday.info/tx/0x2ae14d73247e3499b551b2a0b52962c601f0e18eed983d24f6ac3d44687f904c) |
| TollgateWorks | [`0xbdd3b3dc…eb7b`](https://explorer-test.qday.info/address/0xbdd3b3dcc124951dab5ae5c0474f8729a7c2eb7b) | [`0x2a163022…`](https://explorer-test.qday.info/tx/0x2a1630227d9932086ba5a8c15c7d72a28e430498dcc2aa4d957eefae8726ef6a) |
| ML-DSA-65 verifier | [`0xffb0987c…b125`](https://explorer-test.qday.info/address/0xffb0987c67e8d70bd98941c9fff2c9bc02f2b125) | [`0xaadb549e…`](https://explorer-test.qday.info/tx/0xaadb549e4a7124ee1b2292472d5656e9c1aea2c0b1e3ed0d676cb9fea12d0576) |

## Innovation (20)

| Claim | Check it |
|---|---|
| AI agents pay per read through HTTP 402 and a signed license request | [`web/app/api/works/[slug]/route.ts`](../web/app/api/works/%5Bslug%5D/route.ts), [`packages/tollgate/src/index.ts`](../packages/tollgate/src/index.ts) (`fetchLicensed`) |
| Each read leaves an on-chain license anyone can query | `licenseExpiry(licensee, workId, scope)` on Tollgate; the site's [/verify](../web/app/verify/page.tsx) page calls it with no wallet |
| Publisher terms sealed with ML-DSA-65, verified on-chain | Seal: [`0xc81ac378…`](https://explorer-test.qday.info/tx/0xc81ac37858e438d5220e0439a1133e8933911bad10d247256b0b99a291f5bb8e) (3,837,455 gas) |

## Use of the platform (15)

| Claim | Check it |
|---|---|
| Payments in QDay's tUSD8 | Every license above moves tUSD8; see the `Transfer` logs on any license tx |
| Gasless deposit and direct payment with tUSD8's EIP-3009 | `depositWithAuthorization` and `licenseWithAuthorization` in [`Tollgate.sol`](../contracts/src/Tollgate.sol); fork test `test_GaslessDepositAndDirectLicenseWithRealTusd8` in [`test/fork/AevumFork.t.sol`](../contracts/test/fork/AevumFork.t.sol) |
| Built for Aevum's Shanghai EVM | `evm_version = "shanghai"` in [`foundry.toml`](../contracts/foundry.toml); `node tools/check-shanghai.mjs` finds no Cancun-only opcodes; the verifier is pinned to ml-dsa-fv v3 because v4 uses `MCOPY` |
| x402-shaped 402 responses | `paymentRequired()` in the gateway route, scheme `tollgate-license`, network `qday-aevum-testnet` |

## Utility (15)

Eleven licenses issued on-chain by 11 Dec, for 0.23 tUSD8 in total:

| Work | Price | Gas | Tx |
|---|---|---|---|
| #2 Harvest now, forge later (drill) | 0.02 | 183,876 | [`0x6ca92e52…`](https://explorer-test.qday.info/tx/0x6ca92e5293558e2d08e329768bcc80fb5fd9d68adec2733e2f230bf1de51091e) |
| #3 Paying machines (drill) | 0.03 | 198,293 | [`0x92ebbe6c…`](https://explorer-test.qday.info/tx/0x92ebbe6c21250b2405ae597c625778dad43a6f7df469b0b91dfd629258b5370e) |
| #1 Q-Day and your keys (demo agent) | 0.02 | 181,205 | [`0x530794ee…`](https://explorer-test.qday.info/tx/0x530794ee0e5e21fb712bcad21686416f5ba9e9201f6c2455bac722553b301883) |
| #2 Harvest now, forge later (demo agent) | 0.02 | 166,776 | [`0x135c476e…`](https://explorer-test.qday.info/tx/0x135c476e4f14b4b5ad1688ab442607af8770608c4018515b51d0f4eb1dde4a20) |
| #4 Who licensed this? (demo agent) | 0.02 | 166,776 | [`0x891762ea…`](https://explorer-test.qday.info/tx/0x891762eafda539498893fbc41960650ba7ce320f3c320557d059b2540ce6f56d) |
| #1 Q-Day and your keys (demo agent, 9 Dec) | 0.02 | 164,361 | [`0xf72cb57b…`](https://explorer-test.qday.info/tx/0xf72cb57b8b02dce28b8d2bb3325e45ceea51284181267cc73fb4f9cdaa586790) |
| #2 Harvest now, forge later (demo agent, 9 Dec) | 0.02 | 149,676 | [`0x10317603…`](https://explorer-test.qday.info/tx/0x10317603ad168acb2b2b3062b8001f87f8722c1639415c0d406085103050df09) |
| #4 Who licensed this? (demo agent, 9 Dec) | 0.02 | 149,688 | [`0xa62e80ab…`](https://explorer-test.qday.info/tx/0xa62e80ab837b62aaa794e474e70686167e751fadf816d27937525540d1075764) |
| #1 Q-Day and your keys (deployed site, 11 Dec) | 0.02 | 164,361 | [`0xef7f1e88…`](https://explorer-test.qday.info/tx/0xef7f1e883e24e9463517b9d056cd024dac7315e25084d19003676f219aa5484c) |
| #2 Harvest now, forge later (deployed site, 11 Dec) | 0.02 | 149,676 | [`0xa3a5e269…`](https://explorer-test.qday.info/tx/0xa3a5e269cb3b1a47d5e1bc82d56a8c8e79f85171fb21e408975913d448932eb9) |
| #4 Who licensed this? (deployed site, 11 Dec) | 0.02 | 149,688 | [`0xbaac8945…`](https://explorer-test.qday.info/tx/0xbaac89453c4196346e49b77b27726e61691129db0dfc4a14677ab910c1f45d1c) |

Works #1 and #3 pay a 20% co-author split in the same transaction. The 9 and 11 Dec licenses renew ones that had expired, so their storage slot was already set and they cost less gas. READ licenses last one day, so new licenses keep appearing as people run the demo; the home page reads the current list from the chain.

## Safety (15)

Each refusal below was sent with a fixed gas limit so it was mined, and the revert reason shows on the explorer.

| Revert | What was tried | Tx |
|---|---|---|
| `ScopeNotAllowed` | A prompt-injected agent buys a TRAIN license | [`0x1b81d2f5…`](https://explorer-test.qday.info/tx/0x1b81d2f531f7648e20ce611a28c9b31d1101d90121d38d769dae5b7339051d2e) |
| `PublisherNotAllowed` | The agent is lured to a publisher not on the allowlist | [`0x20a36d93…`](https://explorer-test.qday.info/tx/0x20a36d931a7e4324c6d907d1016d091624cf9ca71366374d84bb6367a39c7187) |
| `TermsChanged` | The price was raised after the quote | [`0x633e090f…`](https://explorer-test.qday.info/tx/0x633e090fdc6d669b5b7939399d81e4be8556271e7e488b052b0b1fd82aa0784d) |
| `BadSignature` | A relayer edits the max price in a signed request | [`0x97f4cf63…`](https://explorer-test.qday.info/tx/0x97f4cf63285f9bb23c291bc284e8a3fd3bff6093972059ebdf78e687c17ef06b) |
| `RequestUsed` | A relayer replays the same signed request | [`0x7ad55ba9…`](https://explorer-test.qday.info/tx/0x7ad55ba9d48aec62ae0cff019061b14b91e61b5aee268089ad85ee164300e2f5) |
| `DailyCapExceeded` | A third purchase passes the 0.05 daily cap | [`0x926f7cc2…`](https://explorer-test.qday.info/tx/0x926f7cc289d13e8ff91e7c815a86bd2602692df255bb0c8d4ed47bc6fa31a2ee) |
| `NoSession` | A revoked agent tries again | [`0x9ae8d33d…`](https://explorer-test.qday.info/tx/0x9ae8d33dbeeadf2490f976249971d244ce56ea31d0f2795a6ed03539bc284e3d) |
| `WorkIsSealed` | ECDSA-only terms change on the sealed work | [`0xec116298…`](https://explorer-test.qday.info/tx/0xec1162983adbaed08d0280d83e19e7b5d2cc834b5f9c51a9fdf68d496f77f42b) |
| `WorkIsSealed` | ECDSA-only transfer of the sealed work | [`0x161c8307…`](https://explorer-test.qday.info/tx/0x161c83079f0cdc925d8c6822aacab652449f8a56adce94c098e64d27090fa932) |

And the accepted post-quantum path: the owner changes the sealed work's terms with an ML-DSA-65 signature, submitted by a different address, in [`0x1f594378…`](https://explorer-test.qday.info/tx/0x1f59437879f92c0c3e91a69055b8b289272d76fac81aa1eb83701f0bf00d3cd2) (3,836,616 gas).

Threat model: section 7 of [`DESIGN.md`](DESIGN.md), thirteen cases with what stops each one and what is left.

Tests, run with Foundry 1.10.1:

| Suite | Result | Command |
|---|---|---|
| Unit and fuzz ([`Tollgate.t.sol`](../contracts/test/Tollgate.t.sol), [`Works.t.sol`](../contracts/test/Works.t.sol), [`Verifier.t.sol`](../contracts/test/Verifier.t.sol)) | 57 passed | `forge test --no-match-path 'test/fork/*'` |
| Fork against live Aevum ([`AevumFork.t.sol`](../contracts/test/fork/AevumFork.t.sol)) | 3 passed | `forge test --match-path 'test/fork/*' --fork-url https://rpc-test.qday.info` |
| Upstream ML-DSA-65 vectors through the pinned verifier | 15 valid accepted, 42 invalid rejected | part of `Verifier.t.sol` |

## User experience (15)

- One page shows the whole flow: the home page steps through a paid read, a poisoned page and a sealed work, each on-chain step linked to its transaction.
- No wallet is needed to watch the agent pay ([/demo](../web/app/demo/page.tsx)) or to verify a license ([/verify](../web/app/verify/page.tsx)).
- The agent never pays gas or holds funds; the licensee signs once to grant a session.

## Demo (10)

The live site runs the agent against Aevum on demand. "Ask a research question" pays for up to three READ licenses (or re-reads for free if they are still valid) and answers with citations linked to their license transactions. "Feed it a poisoned page" shows the two refusals and spends nothing. Both are staged honestly: the poisoned page and its publisher exist only for the demo.

## Documentation (10)

- [`README.md`](../README.md): what it is, how to run it, addresses.
- [`WHITEPAPER.md`](WHITEPAPER.md), also at `/whitepaper` on the site.
- [`DESIGN.md`](DESIGN.md): contracts, state machines, HTTP flow, threat model, written before the code, with a list of changes made during the build.
