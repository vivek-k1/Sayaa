import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { rankSafeHavens } from "../src/lib/geo/havens";
import { buildCorridorHeatmap } from "../src/lib/geo/heatmap";
import { getCorridor, isCorridorId } from "../src/lib/geo/seed-corridor";
import { scoreRouteSegments } from "../src/lib/geo/safety-engine";

const server = new McpServer({ name: "sayaa-safety", version: "1.0.0" });

server.registerTool(
  "evaluate_route_safety",
  {
    description: "Score the bundled safest or fastest night walk with length-weighted mean and CVaR_15. Does not call a map vendor.",
    inputSchema: {
      corridorId: z.enum(["south-delhi", "bengaluru"]),
      preference: z.enum(["safest", "fastest"]),
    },
  },
  async (args) => {
    const corridor = getCorridor(args.corridorId);
    const route = corridor.fallbackRoutes[args.preference];
    const score = scoreRouteSegments(route.segments);
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            corridor: corridor.label,
            preference: args.preference,
            distanceM: route.distanceM,
            durationSec: route.durationSec,
            darkStretchM: route.darkStretchM,
            cues: route.cues,
            ...score,
          }),
        },
      ],
    };
  },
);

server.registerTool(
  "get_h3_corridor_status",
  {
    description: "Return H3 resolution 9 corridor scores. Exact community-report coordinates are never included.",
    inputSchema: { corridorId: z.string() },
  },
  async (args) => {
    if (!isCorridorId(args.corridorId)) {
      return { content: [{ type: "text" as const, text: JSON.stringify({ error: "Unknown corridor" }) }], isError: true };
    }
    const corridor = getCorridor(args.corridorId);
    const heat = buildCorridorHeatmap(corridor, corridor.reports);
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            corridor: corridor.label,
            hour24: corridor.hour24,
            cells: heat.features.map((feature) => feature.properties),
          }),
        },
      ],
    };
  },
);

server.registerTool(
  "find_nearest_safe_havens",
  {
    description: "Find up to three open 24×7 Safe Havens within 600 meters of a lat/lng fix.",
    inputSchema: {
      corridorId: z.enum(["south-delhi", "bengaluru"]),
      lat: z.number(),
      lng: z.number(),
    },
  },
  async (args) => {
    const corridor = getCorridor(args.corridorId);
    const havens = rankSafeHavens({ lat: args.lat, lng: args.lng }, corridor.havens, 3, 600).map((haven) => ({
      id: haven.id,
      name: haven.name,
      kind: haven.kind,
      distanceM: Math.round(haven.distanceM),
      compass: haven.compass,
      bearingDeg: Math.round(haven.bearingDeg),
      open24x7: haven.open24x7,
    }));
    return { content: [{ type: "text" as const, text: JSON.stringify({ havens }) }] };
  },
);

async function main(): Promise<void> {
  console.error("sayaa safety mcp listening on stdio");
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  void main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
