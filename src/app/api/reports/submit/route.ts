import { randomUUID } from "node:crypto";
import { latLngToCell } from "h3-js";
import { moderateReport } from "@/lib/ai/moderate";
import { isCorridorId } from "@/lib/geo/seed-corridor";
import { getStore } from "@/lib/geo/store";
import type { DecayCategory, SafetipinKey } from "@/lib/geo/types";
import { readJson } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHIP: Record<string, { dimension: SafetipinKey; decayClass: DecayCategory; polarity?: -1 | 1 }> = {
  lighting: { dimension: "lighting", decayClass: "infrastructure", polarity: -1 },
  crowd: { dimension: "crowd", decayClass: "transient_threat", polarity: -1 },
  obstruction: { dimension: "walkpath", decayClass: "infrastructure", polarity: -1 },
  reassurance: { dimension: "feeling", decayClass: "positive_checkin", polarity: 1 },
};

export async function POST(request: Request): Promise<Response> {
  const body = await readJson(request);
  const corridorId = typeof body.corridorId === "string" && isCorridorId(body.corridorId) ? body.corridorId : null;
  const lat = typeof body.lat === "number" ? body.lat : null;
  const lng = typeof body.lng === "number" ? body.lng : null;
  const text = typeof body.text === "string" ? body.text : "";
  if (!corridorId || lat == null || lng == null) {
    return Response.json({ accepted: false, rejectionReason: "Corridor and a map location are required." }, { status: 400 });
  }

  const moderation = await moderateReport(text);
  const chip = typeof body.chip === "string" ? CHIP[body.chip] : undefined;
  const h3Res9 = latLngToCell(lat, lng, 9);
  const h3Res10 = latLngToCell(lat, lng, 10);
  const dimension = (chip?.dimension ?? moderation.dimension) as SafetipinKey;
  const decayClass = chip?.decayClass ?? moderation.decayClass;
  const polarity = chip?.polarity ?? (moderation.polarity < 0 ? -1 : 1);
  if (moderation.accepted) {
    getStore().addReport({
      id: randomUUID(),
      corridorId,
      h3Res9,
      h3Res10,
      text: moderation.redactedText,
      category: decayClass,
      dimension,
      polarity,
      ageHours: 0,
      reportedAt: new Date().toISOString(),
    });
  }

  return Response.json({
    accepted: moderation.accepted,
    rejectionReason: moderation.rejectionReason,
    redactedText: moderation.redactedText,
    dimension,
    decayClass,
    polarity,
    h3Res9,
    h3Res10,
    mode: moderation.mode,
    model: moderation.model,
    cacheReadInputTokens: moderation.cacheReadInputTokens,
    inputTokens: moderation.inputTokens,
    note: "Exact pin discarded. Public heat uses H3 resolution 9 and hides counts under 3.",
  });
}
