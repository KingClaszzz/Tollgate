#!/usr/bin/env node
// Real ML-DSA-65 keys and signatures for the Foundry tests (called through vm.ffi).
//   node test/ffi/pq.mjs pk   <32-byte seed hex>
//   node test/ffi/pq.mjs sign <32-byte seed hex> <message hex>
// Prints 0x-prefixed hex, which forge decodes to bytes.
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

const [, , command, seedHex, messageHex] = process.argv;
const bytes = (hex) => Uint8Array.from(Buffer.from((hex ?? "").replace(/^0x/, ""), "hex"));
const out = (b) => process.stdout.write("0x" + Buffer.from(b).toString("hex"));

const seed = bytes(seedHex);
if (seed.length !== 32) {
  console.error("seed must be 32 bytes");
  process.exit(1);
}
const keys = ml_dsa65.keygen(seed);
if (command === "pk") out(keys.publicKey);
else if (command === "sign") out(ml_dsa65.sign(bytes(messageHex), keys.secretKey));
else {
  console.error("usage: pq.mjs pk|sign <seed> [message]");
  process.exit(1);
}
