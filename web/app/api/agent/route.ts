import { runAgent, type Step } from "@/lib/agent";
import { rateLimited } from "@/lib/server";

export const dynamic = "force-dynamic";
export const maxDuration = 120;
// Next to the Aevum RPC: from US regions its transaction calls time out.
export const preferredRegion = "sin1";

// One run at a time: the relayer signs sequential transactions and the agent spends real test funds.
let busy = false;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const scenario = url.searchParams.get("scenario") === "injected" ? "injected" : "research";
  const ip = req.headers.get("x-vercel-forwarded-for") ?? req.headers.get("x-forwarded-for") ?? "local";
  if (rateLimited(`agent:${ip}`, 5, 10 * 60_000)) return Response.json({ error: "Try again in a few minutes." }, { status: 429 });
  if (busy) return Response.json({ error: "The agent is running for someone else. Try again in a moment." }, { status: 409 });

  busy = true;
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (s: Step) => controller.enqueue(encoder.encode(`data: ${JSON.stringify(s, (_, v) => (typeof v === "bigint" ? v.toString() : v))}\n\n`));
      try {
        await runAgent(scenario, url.origin, send);
      } catch (e) {
        send({ kind: "say", text: `Agent stopped: ${(e as Error).message}` });
      } finally {
        busy = false;
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } });
}
