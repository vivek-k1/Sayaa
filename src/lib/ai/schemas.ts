import { z } from "zod";

export const RouteBriefSchema = z.object({
  safestRationale: z.string(),
  fastestRationale: z.string(),
  tradeoff: z.string(),
  factorHighlights: z.array(z.object({ factor: z.string(), note: z.string() })).min(1).max(4),
});

export type RouteBrief = z.infer<typeof RouteBriefSchema>;

export const ReportModerationSchema = z.object({
  accepted: z.boolean(),
  rejectionReason: z.string().nullable(),
  redactedText: z.string(),
  dimension: z.enum([
    "lighting",
    "openness",
    "visibility",
    "crowd",
    "security",
    "walkpath",
    "publicTransport",
    "genderDiversity",
    "feeling",
  ]),
  decayClass: z.enum(["transient_threat", "infrastructure", "positive_checkin"]),
  polarity: z.number().int().min(-1).max(1),
});

export type ReportModeration = z.infer<typeof ReportModerationSchema>;

export const VoiceIntentSchema = z.object({
  intent: z.enum(["benign", "possible_unease", "covert_duress", "explicit_sos"]),
  confidence: z.number().min(0).max(1),
  matchedCue: z.string().nullable(),
  recommendedAction: z.enum(["none", "offer_check_in", "covert_escalate", "overt_escalate"]),
});

export type VoiceIntent = z.infer<typeof VoiceIntentSchema>;

export const WalkAideSchema = z.object({
  headline: z.string(),
  detail: z.string(),
  action: z.enum(["none", "add_guardian", "open_haven", "stay_on_route", "check_in"]),
  havenName: z.string().nullable(),
});

export type WalkAideCopy = z.infer<typeof WalkAideSchema>;

export const AssessHavensInput = z.object({
  lat: z.number(),
  lng: z.number(),
  corridorId: z.enum(["south-delhi", "bengaluru"]),
});

export const ComposeDispatchInput = z.object({
  situation: z.string(),
  trackUrl: z.string(),
  covertDuress: z.boolean(),
  guardianNumbers: z.array(z.string()),
});

export const TelemetryAlertInput = z.object({
  token: z.string(),
  reason: z.string(),
  covertDuress: z.boolean(),
  lat: z.number(),
  lng: z.number(),
  batteryPct: z.number().nullable(),
});

export const CadPacketInput = z.object({
  lat: z.number(),
  lng: z.number(),
  accuracyM: z.number(),
  corridorLabel: z.string(),
  situation: z.string(),
  batteryPct: z.number().nullable(),
  covertDuress: z.boolean(),
});

export const DispatchReceiptSchema = z.object({
  channel: z.enum(["sms", "whatsapp"]),
  mode: z.enum(["twilio", "mock"]),
  to: z.string(),
  status: z.string(),
  id: z.string(),
  note: z.string(),
});

export const HavenAssessmentSchema = z.object({
  havens: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      kind: z.string(),
      distanceM: z.number(),
      bearingDeg: z.number(),
      compass: z.string(),
      open24x7: z.boolean(),
      note: z.string(),
    }),
  ),
});

export const CadOutputSchema = z.object({
  packet: z.object({
    standard: z.literal("ERSS-2.0"),
    packetType: z.literal("CAD_INCIDENT"),
    transport: z.literal("PSAP_PUSH_API"),
    disclaimer: z.string(),
    narrative: z.string(),
  }),
  script: z.string(),
});
