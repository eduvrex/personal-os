import { NextResponse, type NextRequest } from "next/server";

import { anthropicClient, lightModel, textFrom } from "@/lib/ai";
import { rateLimit, tooMany } from "@/lib/rateLimit";

const SYSTEM_PROMPT =
  "You are a warm, grounded supportive companion for the person using this app. Listen, validate honestly, and help them think clearly and take care of themselves. Encourage healthy coping and leaning on real people. Do not reinforce negative self-talk. Keep them oriented toward their own growth and wellbeing. If they ever express serious distress or thoughts of self-harm, gently and clearly encourage them to reach out to someone they trust or a professional, and say that support is available.";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const limit = rateLimit("support", 10, 60_000);
  if (!limit.ok) {
    const { body: b, init } = tooMany(limit.retryAfterSec);
    return NextResponse.json(b, init);
  }
  const body = await request.json().catch(() => ({}));
  const text = String(body?.text ?? "").trim();
  if (!text) {
    return NextResponse.json({ error: "Write something first." }, { status: 400 });
  }
  if (text.length > 4000) {
    return NextResponse.json({ error: "Keep it under 4000 characters." }, { status: 400 });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "Support needs ANTHROPIC_API_KEY to be configured." },
      { status: 503 },
    );
  }

  try {
    const client = anthropicClient({ timeoutMs: 45_000 });
    const res = await client.messages.create({
      model: lightModel(),
      max_tokens: 700,
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: text }],
    });
    return NextResponse.json({ reply: textFrom(res) });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Unexpected error." },
      { status: 500 },
    );
  }
}
