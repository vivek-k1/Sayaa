# Sayaa

Nighttime walking safety for the last mile. The map opens immediately: Safest versus Fastest, scored with Safetipin parameters, Bayesian OSM shrinkage, and a worst-15% tail (`CVaR_15`). Claude 5.5 explains the tradeoff and, if a walk turns into an emergency, runs four strict tools. It does not invent coordinates, and it does not dispatch police.

## Run

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000. The app runs with no API keys. Missing keys return `mode: "local-fallback"` for briefings, moderation, voice intent, and escalation receipts.

```bash
npm run build
npm start
```

Production listens on port 3000. Live trips are written to `./data/sayaa-store.json` (or `SAYAA_DATA_DIR`). Ending a trip deletes its coordinates from that file. The demo drawer is absent from production unless `NEXT_PUBLIC_SAYAA_DEMO=1`. Set that before `npm run build`, because Next inlines public env at build time.

## Environment

| Variable | Role |
| --- | --- |
| `ANTHROPIC_API_KEY` | Real `claude-sonnet-5-5` briefings, the walk aide, and emergency `toolRunner`, plus `claude-haiku-5-5` for voice intent and report moderation. |
| `DEEPGRAM_API_KEY` | Server-minted Nova-3 JWT. Unset falls back to the Web Speech API. |
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Optional Realtime broadcast. Unset uses `BroadcastChannel` plus polling, including two tabs on one machine. |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` / `TWILIO_FROM_NUMBER` / `TWILIO_WHATSAPP_FROM` | SMS and WhatsApp (`whatsapp:` prefix). Unset returns structured mock receipts. India production SMS failover is MSG91. |
| `NEXT_PUBLIC_APP_URL` | Origin used in revocable `/track/[token]` links when the request host is missing. |
| `SAYAA_DATA_DIR` | Folder for the trip file. Default `./data`. |
| `NEXT_PUBLIC_SAYAA_DEMO` | `1` keeps the demo drawer in a production build. |

`ANTHROPIC_API_KEY`, `DEEPGRAM_API_KEY`, and `TWILIO_AUTH_TOKEN` are read only on the server.

## Hackathon demo

In development, press `Ctrl+Shift+D` on the map. The drawer can switch to the prepared 250 m night story. The default map uses Valhalla or OSRM streets.

1. Start Simulated Walk.
2. Inject 120m Deviation into Dark Alley. The sheet collapses to a 45s countdown.
3. Enter safety PIN `1234`, or duress PIN `9999`. Duress shows **Journey Paused — You're Safe** and still alerts guardians.
4. Open Live Guardian Tab. End Trip Safely on the traveler side. The guardian link locks with **Trip Ended Safely — Live Location Revoked**.

The drawer also shows `cache_read_input_tokens`, whether the call was Haiku 5.5 or Sonnet 5.5, and `toolRunner` latency.

Default corridor: Hauz Khas Metro → Safdarjung Enclave at 11:15 PM. Switch to Indiranagar 100ft Rd → Domlur at 11:30 PM from the top bar.

## Checks

```bash
npx tsc --noEmit
npm test
npm run build
```

## MCP

The stdio server in `mcp/safety-server.ts` exposes `evaluate_route_safety`, `get_h3_corridor_status`, and `find_nearest_safe_havens`. Logs go to stderr.

```bash
npx @modelcontextprotocol/inspector npx tsx mcp/safety-server.ts
```

## What is deliberately not claimed

Sayaa prepares guardian messages and an ERSS 2.0 readout for a human Dial 112 call. It does not submit that packet to a police CAD and it does not auto-dispatch officers.
