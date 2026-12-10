import { classifyTranscript } from "@/lib/ai/voice-intent";
import { readJson } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const body = await readJson(request);
  const transcript = typeof body.transcript === "string" ? body.transcript : "";
  const covertPhrase = typeof body.covertPhrase === "string" ? body.covertPhrase : "I left the blue keys at reception";
  const result = await classifyTranscript(transcript, covertPhrase);
  return Response.json(result);
}
