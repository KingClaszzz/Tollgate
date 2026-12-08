"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";

/** Same drawing as brand/mark.svg; the cabinet follows the text colour, the arm lifts on hover. */
export function Mark() {
  const id = useId().replace(/[^a-z0-9]/gi, ""); // safe inside url(#…)
  return (
    <svg width="30" height="30" viewBox="4 12 58 44" overflow="visible" aria-hidden="true">
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="20" x2="60">
          <stop offset=".25" stopColor="#60f2ff" /><stop offset=".25" stopColor="#0257ff" />
          <stop offset=".5" stopColor="#0257ff" /><stop offset=".5" stopColor="#ff6ee7" />
          <stop offset=".75" stopColor="#ff6ee7" /><stop offset=".75" stopColor="#ffa768" />
        </linearGradient>
      </defs>
      <rect x="7" y="31" width="16" height="23" rx="3" fill="currentColor" />
      <rect x="11" y="40" width="8" height="2.4" rx="1.2" fill="var(--bg)" />
      <g className="arm">
        <rect transform="rotate(-14 15 31)" x="15" y="27.5" width="45" height="7" rx="3.5" fill={`url(#${id})`} />
      </g>
      <circle cx="15" cy="31" r="5.2" fill="currentColor" />
      <circle cx="15" cy="31" r="1.8" fill="var(--bg)" />
    </svg>
  );
}

export default function Nav() {
  const path = usePathname();
  const nav = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - innerHeight;
      nav.current?.style.setProperty("--p", String(max > 0 ? scrollY / max : 0));
      setScrolled(scrollY > 40);
    };
    onScroll();
    addEventListener("scroll", onScroll, { passive: true });
    return () => removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => setOpen(false), [path]);

  const link = (href: string, label: string) => (
    <Link href={href} aria-current={path === href ? "page" : undefined} onClick={() => setOpen(false)}>{label}</Link>
  );

  return (
    <nav ref={nav} className={`nav${scrolled ? " scrolled" : ""}${open ? " open" : ""}`} aria-label="Main">
      <Link href="/" className="brand"><Mark />Tollgate</Link>
      <div className="links" id="nav-links">
        {link("/#loop", "How it works")}
        {link("/#proof", "Proof")}
        {link("/#code", "Code")}
        {link("/news", "Publication")}
        {link("/verify", "Verify")}
        {link("/whitepaper", "Whitepaper")}
      </div>
      <button className="btn line small menu" aria-expanded={open} aria-controls="nav-links" onClick={() => setOpen(!open)}>
        {open ? "Close" : "Menu"}
      </button>
      <Link href="/demo" className="btn small">Run the agent</Link>
      <span className="progress" aria-hidden="true" />
    </nav>
  );
}
