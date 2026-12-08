"use client";

import { useEffect, useRef } from "react";

const ROW = 30;
const TOP = 132; // clear of the floating nav
const HEX = "0123456789abcdef";

/** Lines of the publication drift through a gate: hashed before it, readable after it. */
export default function Stream({ lines }: { lines: string[] }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const css = getComputedStyle(document.documentElement);
    const color = (v: string) => css.getPropertyValue(v).trim();
    const [ink, mute, paid] = [color("--ink"), color("--mute"), color("--paid")];
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const font = `14px ${css.getPropertyValue("--font-mono") || "monospace"}`;

    let W = 0, H = 0, cw = 8.4, frame = 0, visible = true;
    const start = performance.now();
    let rows: { plain: string; hex: string; speed: number; offset: number }[] = [];

    const build = () => {
      const dpr = Math.min(devicePixelRatio, 2);
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      canvas.width = W * dpr;
      canvas.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.font = font;
      cw = ctx.measureText("0").width;
      let seed = 7;
      const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      rows = Array.from({ length: Math.ceil((H - TOP) / ROW) }, (_, r) => {
        let plain = "";
        for (let k = r; plain.length * cw < W * 1.2; k += 5) plain += lines[k % lines.length] + "   ";
        const hex = [...plain].map((c, i) => (c === " " ? " " : HEX[(c.charCodeAt(0) * 7 + i * 13 + r) % 16])).join("");
        return { plain: plain + plain, hex: hex + hex, speed: 14 + rand() * 26, offset: rand() * plain.length * cw };
      });
    };

    const draw = (t: number) => {
      ctx.clearRect(0, 0, W, H);
      ctx.font = font;
      const gate = Math.round(W * (W < 700 ? 0.55 : 0.68));
      rows.forEach((row, r) => {
        const span = (row.plain.length / 2) * cw;
        const x0 = ((row.offset + (t / 1000) * row.speed) % span) - span;
        const y = TOP + r * ROW;
        const cut = Math.max(0, Math.min(row.plain.length, Math.ceil((gate - x0) / cw)));
        const fresh = Math.ceil(56 / cw);
        ctx.globalAlpha = 0.22;
        ctx.fillStyle = mute;
        ctx.fillText(row.hex.slice(0, cut), x0, y);
        ctx.globalAlpha = 0.9;
        ctx.fillStyle = paid;
        ctx.fillText(row.plain.slice(cut, cut + fresh), x0 + cut * cw, y);
        ctx.globalAlpha = 0.42;
        ctx.fillStyle = ink;
        ctx.fillText(row.plain.slice(cut + fresh), x0 + (cut + fresh) * cw, y);
      });
      ctx.globalAlpha = 0.7;
      ctx.fillStyle = paid;
      // The gate drops into place on first load.
      const drop = still ? 1 : 1 - (1 - Math.min(1, (t - start) / 900)) ** 3;
      ctx.fillRect(gate - 1, TOP - 20, 1, (H - TOP + 20) * drop);
      ctx.globalAlpha = 1;
      ctx.fillText("402", gate - cw * 1.5, TOP - 32);
    };

    const loop = (t: number) => {
      if (visible) draw(t);
      frame = requestAnimationFrame(loop);
    };

    const resized = new ResizeObserver(() => { build(); draw(performance.now()); });
    resized.observe(canvas);
    document.fonts.ready.then(build); // glyph width changes once the web font arrives
    const seen = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    seen.observe(canvas);
    if (!still) frame = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(frame); resized.disconnect(); seen.disconnect(); };
  }, [lines]);

  return <canvas ref={ref} aria-hidden="true" />;
}
