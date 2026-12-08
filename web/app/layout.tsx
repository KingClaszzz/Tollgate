import type { Metadata } from "next";
import Link from "next/link";
import { Hanken_Grotesk, JetBrains_Mono } from "next/font/google";
import { addresses, explorerAddress } from "@tollgate/core";
import Nav, { Mark } from "./ui/Nav";
import "./globals.css";

const sans = Hanken_Grotesk({ subsets: ["latin"], weight: ["200", "300", "400", "500", "600"], variable: "--font-sans" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono" });

export const metadata: Metadata = {
  title: "Tollgate: AI agents pay to read, every read is a license",
  description: "Publishers charge AI agents per read in tUSD8 on QDay Aevum. Each read leaves an on-chain license; terms can be sealed with ML-DSA-65.",
  twitter: { card: "summary_large_image" },
};

const repo = process.env.NEXT_PUBLIC_REPO_URL ?? "https://github.com/KingClaszzz/Tollgate";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable}`}>
      <body>
        <Nav />
        <main>{children}</main>
        <footer>
          <div className="wrap">
            <div className="foot">
              <div>
                <Link href="/" className="brand" style={{ marginBottom: 14 }}><Mark />Tollgate</Link>
                <p style={{ maxWidth: "36ch" }}>Pay-per-read licensing for AI agents, settled on QDay Aevum, with publisher terms sealed by ML-DSA-65.</p>
              </div>
              <div>
                <h4>Use it</h4>
                <ul>
                  <li><Link href="/demo">Run the agent</Link></li>
                  <li><Link href="/news">The Ledger Review</Link></li>
                  <li><Link href="/verify">Verify a license</Link></li>
                </ul>
              </div>
              <div>
                <h4>Contracts</h4>
                <ul>
                  <li><a href={explorerAddress(addresses.tollgate)}>Tollgate</a></li>
                  <li><a href={explorerAddress(addresses.works)}>TollgateWorks</a></li>
                  <li><a href={explorerAddress(addresses.verifier)}>ML-DSA-65 verifier</a></li>
                </ul>
              </div>
              <div>
                <h4>Read</h4>
                <ul>
                  <li><a href="/whitepaper">Whitepaper</a></li>
                  <li><a href={`${repo}/blob/main/docs/DESIGN.md`}>Design and threat model</a></li>
                  <li><a href={repo}>Source</a></li>
                </ul>
              </div>
            </div>
            <p className="fine">
              Testnet only: tUSD8 and tQDAY have no value. The Ledger Review, its rogue dataset page and that page&apos;s publisher are staged
              for the demo. ML-DSA-65 verifier bytecode from eth-act/ml-dsa-fv (Apache-2.0). Built for QDay Aevum Builder Challenge #1.
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
