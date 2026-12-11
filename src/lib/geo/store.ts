import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sanitizeContacts, type GuardianContact } from "../guardians";
import { CORRIDORS } from "./seed-corridor";
import type {
  CommunityReport,
  CorridorId,
  JourneyPhase,
  LatLng,
  LngLat,
} from "./types";

export interface DispatchReceipt {
  channel: "sms" | "whatsapp";
  mode: "twilio" | "mock";
  to: string;
  status: string;
  id: string;
  note: string;
}

export interface HavenSnapshot {
  id: string;
  name: string;
  kind: string;
  distanceM: number;
  bearingDeg: number;
  compass: string;
  open24x7: boolean;
  note: string;
  position: LatLng;
}

export interface CadPacket {
  standard: "ERSS-2.0";
  packetType: "CAD_INCIDENT";
  transport: "PSAP_PUSH_API";
  disclaimer: string;
  incident: {
    type: "DISTRESS_WALK";
    priority: "HIGH";
    source: "CITIZEN_APP_SAYAA";
    createdAt: string;
    covertDuress: boolean;
  };
  location: { lat: number; lng: number; accuracyM: number; corridor: string } | null;
  narrative: string;
  nearestHavens: Array<{ name: string; kind: string; distanceM: number; compass: string }>;
}

export interface ToolLogEntry {
  name: string;
  ok: boolean;
  latencyMs: number;
  detail: string;
}

export interface EscalationSnapshot {
  at: number;
  covertDuress: boolean;
  mode: "claude" | "local-fallback";
  model: string;
  latencyMs: number;
  cacheReadInputTokens: number;
  inputTokens: number;
  reason: string;
  situationBrief: string;
  havens: HavenSnapshot[];
  dispatches: DispatchReceipt[];
  cad: { packet: CadPacket; script: string };
  toolLog: ToolLogEntry[];
  trackUrl: string;
}

export interface ClearedAlert {
  at: number;
  message: string;
}

export interface TripSession {
  token: string;
  corridorId: CorridorId;
  routeId: "safest" | "fastest";
  geometry: LngLat[];
  startedAt: number;
  endedAt: number | null;
  revoked: boolean;
  lastHeartbeatAt: number;
  batteryPct: number | null;
  signal: string | null;
  accuracyM: number | null;
  position: LatLng | null;
  trail: LngLat[];
  deviationM: number | null;
  phase: JourneyPhase;
  covertDuress: boolean;
  deadMan: false | "battery" | "lapse";
  callbackNumber: string | null;
  guardianNumbers: string[];
  guardianContacts: GuardianContact[];
  escalation: EscalationSnapshot | null;
  clearedAlert: ClearedAlert | null;
  liveAlert: { at: number; reason: string; covertDuress: boolean } | null;
  lapseClaimed: boolean;
}

export interface HeartbeatInput {
  token: string;
  lat: number;
  lng: number;
  accuracyM: number;
  batteryPct: number | null;
  signal: string | null;
  deviationM: number | null;
  phase?: JourneyPhase;
}

export interface HeartbeatResult {
  ok: boolean;
  shouldEscalate: boolean;
  reason: "battery" | "lapse" | null;
  trip: TripSession | null;
}

const DEAD_MAN_MS = 90_000;

function seedReports(): CommunityReport[] {
  return CORRIDORS.flatMap((corridor) => corridor.reports.map((report) => ({ ...report })));
}

function isSeedReport(id: string): boolean {
  return /-report-\d+$/.test(id);
}

function isCorridorId(value: unknown): value is CorridorId {
  return value === "south-delhi" || value === "bengaluru";
}

export class SafetyStore {
  reports: CommunityReport[];
  trips = new Map<string, TripSession>();
  audits: Array<{ at: number; token: string; event: string; covertDuress: boolean }> = [];
  private readonly dir: string;
  private readonly persist: boolean;
  private chain: Promise<void> = Promise.resolve();

  constructor(options?: { dir?: string; persist?: boolean }) {
    this.reports = seedReports();
    this.dir = options?.dir ?? process.env.SAYAA_DATA_DIR ?? join(process.cwd(), "data");
    this.persist = options?.persist ?? true;
    if (this.persist) this.load();
  }

  flushed(): Promise<void> {
    return this.chain;
  }

  reportsFor(corridorId: CorridorId): CommunityReport[] {
    return this.reports.filter((report) => report.corridorId === corridorId);
  }

  addReport(report: CommunityReport): void {
    this.reports.push(report);
    this.touch();
  }

  startTrip(input: {
    corridorId: CorridorId;
    routeId: "safest" | "fastest";
    geometry: LngLat[];
    position: LatLng;
    callbackNumber: string | null;
    guardianNumbers: string[];
    guardianContacts?: GuardianContact[];
  }): TripSession {
    const token = randomBytes(24).toString("base64url");
    const now = Date.now();
    const contacts = input.guardianContacts?.length
      ? sanitizeContacts(input.guardianContacts)
      : sanitizeContacts(input.guardianNumbers.map((phone) => ({ name: "", phone })));
    const trip: TripSession = {
      token,
      corridorId: input.corridorId,
      routeId: input.routeId,
      geometry: input.geometry,
      startedAt: now,
      endedAt: null,
      revoked: false,
      lastHeartbeatAt: now,
      batteryPct: null,
      signal: null,
      accuracyM: 10,
      position: input.position,
      trail: [[input.position.lng, input.position.lat]],
      deviationM: 0,
      phase: "MONITORING",
      covertDuress: false,
      deadMan: false,
      callbackNumber: input.callbackNumber,
      guardianNumbers: contacts.map((item) => item.phone),
      guardianContacts: contacts,
      escalation: null,
      clearedAlert: null,
      liveAlert: null,
      lapseClaimed: false,
    };
    this.trips.set(token, trip);
    this.audits.push({ at: now, token, event: "trip-start", covertDuress: false });
    this.touch();
    return trip;
  }

  getTrip(token: string): TripSession | null {
    return this.trips.get(token) ?? null;
  }

  heartbeat(input: HeartbeatInput): HeartbeatResult {
    const trip = this.trips.get(input.token);
    if (!trip || trip.revoked) return { ok: false, shouldEscalate: false, reason: null, trip: null };
    const now = Date.now();
    const gap = now - trip.lastHeartbeatAt;
    trip.lastHeartbeatAt = now;
    trip.position = { lat: input.lat, lng: input.lng };
    trip.accuracyM = input.accuracyM;
    trip.batteryPct = input.batteryPct;
    trip.signal = input.signal;
    trip.deviationM = input.deviationM;
    const activeAlert = Boolean(trip.escalation) && !trip.clearedAlert;
    if (input.phase) {
      const downgrade = input.phase === "MONITORING" || input.phase === "IDLE" || input.phase === "CHECK_IN";
      if (!(activeAlert && downgrade)) trip.phase = input.phase;
    }
    trip.trail = [...trip.trail, [input.lng, input.lat] as LngLat].slice(-240);

    let reason: HeartbeatResult["reason"] = null;
    if (!trip.escalation && !trip.lapseClaimed && input.batteryPct != null && input.batteryPct < 10) {
      trip.deadMan = "battery";
      trip.lapseClaimed = true;
      reason = "battery";
    } else if (!trip.escalation && !trip.lapseClaimed && gap >= DEAD_MAN_MS) {
      trip.deadMan = "lapse";
      trip.lapseClaimed = true;
      reason = "lapse";
    }
    this.touch();
    return { ok: true, shouldEscalate: reason != null, reason, trip };
  }

  /** Marks quiet trips whose heartbeat is older than 90s. A later sweep sends the alert. */
  claimDueLapses(now = Date.now()): TripSession[] {
    const due: TripSession[] = [];
    for (const trip of this.trips.values()) {
      if (trip.revoked || trip.escalation || trip.lapseClaimed || !trip.position) continue;
      if (now - trip.lastHeartbeatAt < DEAD_MAN_MS) continue;
      trip.deadMan = "lapse";
      trip.lapseClaimed = true;
      due.push(trip);
    }
    if (due.length > 0) this.touch();
    return due;
  }

  releaseLapseClaim(token: string): void {
    const trip = this.trips.get(token);
    if (!trip || trip.escalation) return;
    trip.lapseClaimed = false;
    trip.deadMan = false;
    this.touch();
  }

  endTrip(token: string): TripSession | null {
    const trip = this.trips.get(token);
    if (!trip) return null;
    trip.revoked = true;
    trip.endedAt = Date.now();
    trip.phase = "IDLE";
    trip.position = null;
    trip.trail = [];
    trip.geometry = [];
    trip.liveAlert = null;
    this.audits.push({ at: trip.endedAt, token, event: "trip-end", covertDuress: trip.covertDuress });
    this.touch();
    return trip;
  }

  setEscalation(token: string, escalation: EscalationSnapshot, covertDuress: boolean): TripSession | null {
    const trip = this.trips.get(token);
    if (!trip || trip.revoked) return null;
    trip.escalation = escalation;
    trip.clearedAlert = null;
    trip.covertDuress = covertDuress;
    trip.phase = covertDuress ? "COVERT_ESCALATED" : "ESCALATED";
    this.audits.push({ at: escalation.at, token, event: "escalation", covertDuress });
    this.touch();
    return trip;
  }

  clearAlert(token: string): TripSession | null {
    const trip = this.trips.get(token);
    if (!trip || trip.revoked) return null;
    const at = Date.now();
    trip.clearedAlert = { at, message: "Traveler confirmed they are safe and are continuing." };
    trip.phase = "MONITORING";
    trip.covertDuress = false;
    trip.deadMan = false;
    trip.lapseClaimed = false;
    this.audits.push({ at, token, event: "alert-cleared", covertDuress: false });
    this.touch();
    return trip;
  }

  pushLiveAlert(token: string, reason: string, covertDuress: boolean): void {
    const trip = this.trips.get(token);
    if (!trip || trip.revoked) return;
    trip.liveAlert = { at: Date.now(), reason, covertDuress };
    this.touch();
  }

  setPhase(token: string, phase: JourneyPhase): void {
    const trip = this.trips.get(token);
    if (!trip || trip.revoked) return;
    const activeAlert = Boolean(trip.escalation) && !trip.clearedAlert;
    if (activeAlert && (phase === "MONITORING" || phase === "IDLE")) return;
    trip.phase = phase;
    if (phase === "MONITORING") trip.covertDuress = false;
    this.touch();
  }

  private filePath(): string {
    return join(this.dir, "sayaa-store.json");
  }

  private toDisk(): unknown {
    return {
      version: 1,
      reports: this.reports.filter((report) => !isSeedReport(report.id)),
      trips: [...this.trips.values()].slice(-50),
      audits: this.audits.slice(-300),
    };
  }

  private touch(): void {
    if (!this.persist) return;
    const dir = this.dir;
    this.chain = this.chain.then(async () => {
      const body = JSON.stringify(this.toDisk());
      await mkdir(dir, { recursive: true });
      const target = join(dir, "sayaa-store.json");
      const tmp = join(dir, `sayaa-store.${process.pid}.tmp`);
      await writeFile(tmp, body);
      await rm(target, { force: true });
      try {
        await rename(tmp, target);
      } catch {
        await writeFile(target, body);
        await rm(tmp, { force: true });
      }
    }).catch(() => undefined);
  }

  private load(): void {
    const file = this.filePath();
    if (!existsSync(file)) return;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as {
        reports?: CommunityReport[];
        trips?: TripSession[];
        audits?: SafetyStore["audits"];
      };
      if (Array.isArray(parsed.reports)) {
        for (const report of parsed.reports) {
          if (!report || typeof report.id !== "string" || isSeedReport(report.id)) continue;
          if (!isCorridorId(report.corridorId)) continue;
          this.reports.push(report);
        }
      }
      if (Array.isArray(parsed.trips)) {
        for (const trip of parsed.trips) {
          if (!trip || typeof trip.token !== "string" || !isCorridorId(trip.corridorId)) continue;
          const contacts = sanitizeContacts(trip.guardianContacts ?? trip.guardianNumbers?.map((phone) => ({ name: "", phone })));
          this.trips.set(trip.token, {
            ...trip,
            guardianContacts: contacts,
            guardianNumbers: contacts.length ? contacts.map((item) => item.phone) : trip.guardianNumbers ?? [],
            clearedAlert: trip.clearedAlert ?? null,
            lapseClaimed: Boolean(trip.lapseClaimed),
            trail: trip.revoked ? [] : trip.trail ?? [],
            geometry: trip.revoked ? [] : trip.geometry ?? [],
            position: trip.revoked ? null : trip.position ?? null,
          });
        }
      }
      if (Array.isArray(parsed.audits)) this.audits = parsed.audits.slice(-300);
    } catch {
      mkdirSync(this.dir, { recursive: true });
    }
  }
}

const globalStore = globalThis as typeof globalThis & { __sayaaStore?: SafetyStore };

export function getStore(): SafetyStore {
  if (!globalStore.__sayaaStore) globalStore.__sayaaStore = new SafetyStore();
  return globalStore.__sayaaStore;
}
