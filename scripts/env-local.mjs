// Writes web/.env.local from .secrets/wallets.env for local runs. Both files are gitignored.
import { readFileSync, writeFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(".secrets/wallets.env", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => l.split("=")),
);
writeFileSync(
  "web/.env.local",
  [
    `RELAYER_KEY=${env.DEPLOYER_KEY}`,
    `AGENT_KEY=${env.AGENT_KEY}`,
    `LICENSEE_ADDRESS=${env.LICENSEE_ADDRESS}`,
    `PUBLISHER_ADDRESS=${env.PUBLISHER_ADDRESS}`,
    "",
  ].join("\n"),
);
console.log("wrote web/.env.local");
