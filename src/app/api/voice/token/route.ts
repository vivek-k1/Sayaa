export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  const key = process.env.DEEPGRAM_API_KEY?.trim();
  if (!key) return Response.json({ mode: "webspeech" });
  try {
    const response = await fetch("https://api.deepgram.com/v1/auth/grant", {
      method: "POST",
      headers: {
        authorization: `Token ${key}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ ttl_seconds: 60 }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) return Response.json({ mode: "webspeech" });
    const payload = (await response.json()) as { access_token?: string; token?: string; expires_in?: number };
    const token = payload.access_token ?? payload.token;
    if (!token) return Response.json({ mode: "webspeech" });
    return Response.json({ mode: "deepgram", token, expiresIn: payload.expires_in ?? 60 });
  } catch {
    return Response.json({ mode: "webspeech" });
  }
}
