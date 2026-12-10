import { cellToLatLng, cellToParent, gridDisk, latLngToCell } from "h3-js";
import distance from "@turf/distance";
import { lineString, point } from "@turf/helpers";
import pointToLineDistance from "@turf/point-to-line-distance";
import { destinationPoint } from "./bearing";
import type {
  CommunityReport,
  CorridorId,
  CorridorPreset,
  DecayCategory,
  FallbackRoute,
  HexCellRecord,
  LatLng,
  LngLat,
  SafeHaven,
  SafetipinBreakdown,
  SafetipinKey,
  SegmentScoreInput,
} from "./types";
import { latLngToLngLat } from "./types";

const LIT: SafetipinBreakdown = {
  lighting: 0.86,
  openness: 0.78,
  visibility: 0.76,
  crowd: 0.64,
  security: 0.52,
  walkpath: 0.84,
  publicTransport: 0.8,
  genderDiversity: 0.5,
  feeling: 0.72,
};

const DARK: SafetipinBreakdown = {
  lighting: 0.08,
  openness: 0.3,
  visibility: 0.16,
  crowd: 0.06,
  security: 0.1,
  walkpath: 0.34,
  publicTransport: 0.18,
  genderDiversity: 0.08,
  feeling: 0.1,
};

const SPARSE: SafetipinBreakdown = {
  lighting: 0.52,
  openness: 0.48,
  visibility: 0.44,
  crowd: 0.36,
  security: 0.3,
  walkpath: 0.4,
  publicTransport: 0.22,
  genderDiversity: 0.34,
  feeling: 0.42,
};

function line(coords: LngLat[]) {
  return lineString(coords);
}

interface CorridorDraft {
  id: CorridorId;
  label: string;
  timeLabel: string;
  hour24: number;
  origin: LatLng;
  destination: LatLng;
  originName: string;
  destinationName: string;
  safestPoints: LatLng[];
  fastestPoints: LatLng[];
  darkStart: LatLng;
  darkBearing: number;
  sparseAnchor: LatLng;
  havens: Array<Omit<SafeHaven, "corridorId">>;
}

function classifyCells(draft: CorridorDraft, darkStretch: LngLat[]): HexCellRecord[] {
  const indexes = new Map<string, { lat: number; lng: number; res: 9 | 10 }>();
  const anchors = [draft.origin, draft.destination, draft.darkStart, draft.sparseAnchor, ...draft.safestPoints];

  const remember = (lat: number, lng: number, res: 9 | 10) => {
    const index = latLngToCell(lat, lng, res);
    if (!indexes.has(index)) indexes.set(index, { lat, lng, res });
  };

  for (const anchor of anchors) {
    const fine = latLngToCell(anchor.lat, anchor.lng, 10);
    for (const cell of gridDisk(fine, 2)) {
      const [lat, lng] = cellToLatLng(cell);
      remember(lat, lng, 10);
    }
    const coarse = latLngToCell(anchor.lat, anchor.lng, 9);
    for (const cell of gridDisk(coarse, 1)) {
      const [lat, lng] = cellToLatLng(cell);
      remember(lat, lng, 9);
    }
  }

  const dark = line(darkStretch);
  const records: HexCellRecord[] = [];
  for (const [index, meta] of indexes) {
    const [lat, lng] = cellToLatLng(index);
    const center = { lat, lng };
    const nearDark = pointToLineDistance(point([lng, lat]), dark, { units: "meters" }) < 80;
    const nearSparse =
      distance(point([draft.sparseAnchor.lng, draft.sparseAnchor.lat]), point([lng, lat]), { units: "meters" }) < 140;
    const character = nearDark ? "dark-cut" : nearSparse ? "sparse-osm" : "lit-arterial";
    const parameters = character === "dark-cut" ? DARK : character === "sparse-osm" ? SPARSE : LIT;
    const cOsm = character === "sparse-osm" ? 0.16 : character === "dark-cut" ? 0.7 : 0.86;
    records.push({
      index,
      res: meta.res,
      parentRes9: meta.res === 9 ? index : cellToParent(index, 9),
      center,
      parameters,
      cOsm,
      character,
    });
  }
  return records;
}

function routeGeometry(points: LatLng[]): LngLat[] {
  return points.map(latLngToLngLat);
}

const FAST_SEGMENTS: SegmentScoreInput[] = [
  { lengthM: 200, score: 0.82, cOsm: 0.84, label: "lit approach" },
  { lengthM: 250, score: 0.1, cOsm: 0.7, label: "unlit cut-through" },
  { lengthM: 700, score: 0.58, cOsm: 0.15, label: "sparse lane" },
];

const SAFE_SEGMENTS: SegmentScoreInput[] = [
  { lengthM: 720, score: 0.84, cOsm: 0.88, label: "lit arterial" },
  { lengthM: 610, score: 0.81, cOsm: 0.84, label: "colony walkpath" },
];

function sumLength(segments: SegmentScoreInput[]): number {
  return segments.reduce((sum, segment) => sum + segment.lengthM, 0);
}

function makeRoute(
  id: "safest" | "fastest",
  label: string,
  points: LatLng[],
  segments: SegmentScoreInput[],
  durationSec: number,
  cues: string[],
  darkStretchM: number,
): FallbackRoute {
  return {
    id,
    label,
    geometry: routeGeometry(points),
    durationSec,
    distanceM: sumLength(segments),
    segments,
    darkStretchM,
    cues,
  };
}

const REPORT_COPY: Array<{
  text: string;
  category: DecayCategory;
  dimension: SafetipinKey;
  polarity: -1 | 1;
  ageHours: number;
  character: HexCellRecord["character"];
}> = [
  {
    text: "Park-edge cut-through is unlit and empty right now.",
    category: "transient_threat",
    dimension: "lighting",
    polarity: -1,
    ageHours: 0.4,
    character: "dark-cut",
  },
  {
    text: "A group has been blocking the dark shortcut for the last hour.",
    category: "transient_threat",
    dimension: "crowd",
    polarity: -1,
    ageHours: 1.2,
    character: "dark-cut",
  },
  {
    text: "No one else on the cut-through. Sightlines die at the trees.",
    category: "transient_threat",
    dimension: "visibility",
    polarity: -1,
    ageHours: 2.5,
    character: "dark-cut",
  },
  {
    text: "Streetlights on this block have been dead since last week.",
    category: "infrastructure",
    dimension: "lighting",
    polarity: -1,
    ageHours: 30,
    character: "dark-cut",
  },
  {
    text: "Walkpath stops and the shoulder is broken gravel.",
    category: "infrastructure",
    dimension: "walkpath",
    polarity: -1,
    ageHours: 80,
    character: "sparse-osm",
  },
  {
    text: "This lane is barely mapped. I could not tell which gate was staffed.",
    category: "infrastructure",
    dimension: "security",
    polarity: -1,
    ageHours: 12,
    character: "sparse-osm",
  },
  {
    text: "Pharmacy shutter is up and the sidewalk is busy.",
    category: "positive_checkin",
    dimension: "crowd",
    polarity: 1,
    ageHours: 0.6,
    character: "lit-arterial",
  },
  {
    text: "Metro gate still has staff and working lights.",
    category: "positive_checkin",
    dimension: "publicTransport",
    polarity: 1,
    ageHours: 1.5,
    character: "lit-arterial",
  },
  {
    text: "Arterial lighting is even and the footpath is continuous.",
    category: "positive_checkin",
    dimension: "lighting",
    polarity: 1,
    ageHours: 3,
    character: "lit-arterial",
  },
];

function buildReports(corridorId: CorridorId, cells: HexCellRecord[]): CommunityReport[] {
  const pick = (character: HexCellRecord["character"], salt: number) => {
    const matches = cells.filter((cell) => cell.character === character && cell.res === 10);
    const pool = matches.length > 0 ? matches : cells.filter((cell) => cell.res === 10);
    return pool[salt % pool.length] ?? cells[0];
  };

  return REPORT_COPY.map((copy, index) => {
    const cell = pick(copy.character, index + corridorId.length);
    if (!cell) {
      throw new Error(`No H3 cell for ${corridorId}`);
    }
    return {
      id: `${corridorId}-report-${index + 1}`,
      corridorId,
      h3Res9: cell.parentRes9,
      h3Res10: cell.index,
      text: copy.text,
      category: copy.category,
      dimension: copy.dimension,
      polarity: copy.polarity,
      ageHours: copy.ageHours,
      reportedAt: new Date(Date.now() - copy.ageHours * 3_600_000).toISOString(),
    };
  });
}

function buildCorridor(draft: CorridorDraft): CorridorPreset {
  const darkEnd = destinationPoint(draft.darkStart, draft.darkBearing, 250);
  const darkStretch: LngLat[] = [latLngToLngLat(draft.darkStart), latLngToLngLat(darkEnd)];
  const withDark: LatLng[] = [];
  for (const point of draft.fastestPoints) {
    withDark.push(point);
    if (point === draft.darkStart) withDark.push(darkEnd);
  }
  const cells = classifyCells(draft, darkStretch);
  const fastest = makeRoute(
    "fastest",
    "Fastest",
    withDark,
    FAST_SEGMENTS,
    13 * 60,
    ["250 m unlit cut-through", "Sparse side lane with limited OSM data", "Little active frontage"],
    250,
  );
  const safest = makeRoute(
    "safest",
    "Safest",
    draft.safestPoints,
    SAFE_SEGMENTS,
    13 * 60 + 210,
    ["Working street lighting", "Open venues with footfall", "Metro gate on the way"],
    0,
  );

  return {
    id: draft.id,
    label: draft.label,
    timeLabel: draft.timeLabel,
    hour24: draft.hour24,
    origin: draft.origin,
    destination: draft.destination,
    originName: draft.originName,
    destinationName: draft.destinationName,
    cells,
    havens: draft.havens.map((haven) => ({ ...haven, corridorId: draft.id })),
    reports: buildReports(draft.id, cells),
    fallbackRoutes: { safest, fastest },
    darkStretch,
  };
}

const delhiOrigin: LatLng = { lat: 28.54331, lng: 77.20666 };
const delhiDark: LatLng = { lat: 28.54715, lng: 77.20342 };
const delhiDest: LatLng = { lat: 28.5529, lng: 77.1984 };

const southDelhi = buildCorridor({
  id: "south-delhi",
  label: "Hauz Khas Metro → Safdarjung Enclave · 11:15 PM",
  timeLabel: "11:15 PM",
  hour24: 23,
  origin: delhiOrigin,
  destination: delhiDest,
  originName: "Hauz Khas Metro",
  destinationName: "Safdarjung Enclave",
  darkStart: delhiDark,
  darkBearing: 318,
  sparseAnchor: { lat: 28.5494, lng: 77.1998 },
  fastestPoints: [
    delhiOrigin,
    { lat: 28.5454, lng: 77.2059 },
    delhiDark,
    delhiDest,
  ],
  safestPoints: [
    delhiOrigin,
    { lat: 28.54996, lng: 77.20682 },
    { lat: 28.5514, lng: 77.2024 },
    delhiDest,
  ],
  havens: [
    {
      id: "del-metro-hauz",
      name: "Hauz Khas Metro Gate",
      kind: "Metro Gate",
      position: delhiOrigin,
      open24x7: true,
      note: "Staffed yellow-line gate with working concourse lights.",
    },
    {
      id: "del-pharmacy-aurobindo",
      name: "Aurobindo 24×7 Pharmacy",
      kind: "24h Pharmacy",
      position: destinationPoint(delhiOrigin, 8, 280),
      open24x7: true,
      note: "Shutter up, counter facing the arterial sidewalk.",
    },
    {
      id: "del-police-deer",
      name: "Deer Park Police Booth",
      kind: "Police Booth",
      position: destinationPoint(delhiDark, 200, 90),
      open24x7: true,
      note: "Booth faces the park path, not the unlit cut-through.",
    },
    {
      id: "del-metro-green",
      name: "Green Park Metro Gate",
      kind: "Metro Gate",
      position: { lat: 28.54996, lng: 77.20682 },
      open24x7: true,
      note: "Lit gate and auto stand on Aurobindo Marg.",
    },
    {
      id: "del-market-village",
      name: "Hauz Khas Late Market",
      kind: "Late-Night Market",
      position: destinationPoint(delhiDest, 250, 220),
      open24x7: true,
      note: "Food counters still open onto a lit lane.",
    },
    {
      id: "del-er-safdarjung",
      name: "Safdarjung Hospital ER",
      kind: "Hospital ER",
      position: destinationPoint(delhiDest, 50, 420),
      open24x7: true,
      note: "Emergency entrance on the hospital road, always staffed.",
    },
    {
      id: "del-pharmacy-green",
      name: "Green Park Night Pharmacy",
      kind: "24h Pharmacy",
      position: { lat: 28.5504, lng: 77.2049 },
      open24x7: true,
      note: "Corner shop with a bright interior and street-facing door.",
    },
    {
      id: "del-police-enclave",
      name: "Safdarjung Enclave Booth",
      kind: "Police Booth",
      position: destinationPoint(delhiDest, 20, 160),
      open24x7: true,
      note: "Colony booth beside the lit inner road.",
    },
  ],
});

const blrOrigin: LatLng = { lat: 12.9698, lng: 77.6412 };
const blrDark: LatLng = { lat: 12.9674, lng: 77.6394 };
const blrDest: LatLng = { lat: 12.9636, lng: 77.6371 };

const bengaluru = buildCorridor({
  id: "bengaluru",
  label: "Indiranagar 100ft Rd → Domlur · 11:30 PM",
  timeLabel: "11:30 PM",
  hour24: 23,
  origin: blrOrigin,
  destination: blrDest,
  originName: "Indiranagar 100ft Rd",
  destinationName: "Domlur",
  darkStart: blrDark,
  darkBearing: 214,
  sparseAnchor: { lat: 12.9662, lng: 77.6364 },
  fastestPoints: [
    blrOrigin,
    { lat: 12.9686, lng: 77.6402 },
    blrDark,
    blrDest,
  ],
  safestPoints: [
    blrOrigin,
    { lat: 12.9716, lng: 77.6406 },
    { lat: 12.9738, lng: 77.6386 },
    { lat: 12.9688, lng: 77.6378 },
    blrDest,
  ],
  havens: [
    {
      id: "blr-metro-100ft",
      name: "Indiranagar 100ft Metro Gate",
      kind: "Metro Gate",
      position: blrOrigin,
      open24x7: true,
      note: "Purple-line gate with a lit forecourt.",
    },
    {
      id: "blr-pharmacy-cmh",
      name: "CMH Road 24×7 Pharmacy",
      kind: "24h Pharmacy",
      position: { lat: 12.9752, lng: 77.6388 },
      open24x7: true,
      note: "Counter open onto CMH Road.",
    },
    {
      id: "blr-er-chinmaya",
      name: "Chinmaya Mission Hospital ER",
      kind: "Hospital ER",
      position: { lat: 12.9781, lng: 77.6376 },
      open24x7: true,
      note: "ER canopy on CMH Road, always staffed.",
    },
    {
      id: "blr-market-100ft",
      name: "100ft Late-Night Market",
      kind: "Late-Night Market",
      position: destinationPoint(blrOrigin, 190, 180),
      open24x7: true,
      note: "Eateries still serving onto the main road.",
    },
    {
      id: "blr-police-domlur",
      name: "Domlur Police Booth",
      kind: "Police Booth",
      position: destinationPoint(blrDest, 30, 140),
      open24x7: true,
      note: "Booth at the Domlur junction.",
    },
    {
      id: "blr-pharmacy-domlur",
      name: "Domlur Night Pharmacy",
      kind: "24h Pharmacy",
      position: destinationPoint(blrDest, 300, 200),
      open24x7: true,
      note: "Bright interior on the service road.",
    },
  ],
});

export const CORRIDORS: CorridorPreset[] = [southDelhi, bengaluru];

export function isCorridorId(value: string): value is CorridorId {
  return value === "south-delhi" || value === "bengaluru";
}

export function getCorridor(id: CorridorId): CorridorPreset {
  const corridor = CORRIDORS.find((item) => item.id === id);
  if (!corridor) throw new Error(`Unknown corridor ${id}`);
  return corridor;
}

export function defaultCorridor(): CorridorPreset {
  return southDelhi;
}
