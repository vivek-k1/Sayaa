# Sayaa — walkthrough script

**Sayaa: nighttime walking safety for the last mile**  
Vivek Kumar · IIT Madras  
Live: https://sayaa.vercel.app · Repo: https://github.com/vivek-k1/Sayaa

Use this as a spoken script. Times are a guide, not a clock.  
**Do not claim Dial 112 dispatch. Do not put API keys on slides. GPS is never stored in the browser.**

Demo PINs: safety `1234` · duress `9999`.

---

## 1. Open — ~45 seconds

Good evening. I’m Vivek Kumar, IIT Madras.

Sayaa is a nighttime walking safety app for the last mile — the walk from the metro to the gate, from campus to the hostel, from a late class to home.

Most safety apps wait for something to go wrong, then they scream. Sayaa is built the other way around. Before you leave, it scores two real walking routes: **Safest** and **Fastest**. While you walk, a dead-man timer and a walk aide watch the trip. If you need help, Claude does not invent a street or a score. It may only speak facts a tool already returned.

Sayaa **does not dispatch police**. It prepares a guardian message and an ERSS 2.0 readout for a human Dial 112 call. That line is a product promise, not a disclaimer.

---

## 2. The problem — ~40 seconds

Night walks fail in the quiet stretch, not on the main road. Lighting drops. Crowd thins. One dark alley looks like a shortcut.

A GPS share that stays on after you are home is a privacy leak. A panic button you have to look at is a tell. A chatbot that invents “a safer street two blocks left” is dangerous.

Sayaa splits the work in two planes. **Math is TypeScript.** **Language is Claude.** Coordinates, H3 cells, and safety scores are never invented.

---

## 3. How a walk works — ~90 seconds

**Map first.** Dark OpenFreeMap. You pick a destination, then two polylines come from live Valhalla streets, with OSRM as backup. Each route is labeled by source so we never pretend a prepared corridor is a live street.

**Scoring.** Each hex along the path uses nine Safetipin-style parameters — lighting, crowd, openness, walk path, security, gender usage, public transport, and related cues. Sparse OSM is shrunk with a Bayesian prior so one empty tag does not pretend to be “safe.” We then look at the **worst 15% of the walk**, CVaR_15, not only the average. A route that is fine until one black stretch is not a safe route. Composite is 60% mean, 40% tail. Lighting and crowd weights follow the preference you set.

**Claude Sonnet 5.5 briefing.** Structured output: duration, mean, tail, and why Safest costs a few minutes. Hindi or English. If the API key is missing, you still get a schema-valid local fallback — the demo never dies.

**Depart.** A named guardian list on the device. A revocable live link. Heartbeats. A background sweeper, not the guardian page, is what escalates a missed check-in. The guardian GET is a read. If you press I’m Safe during an alert, the alert is cancelled and the guardian sees that you are continuing.

**Walk aide.** On depart, at turns, and at check-in, a short agent calls `read_route_facts`, `list_nearest_havens`, `read_setup`, then one spoken cue. It may only name scores and OSM 24×7 havens the tools returned. Not a chat sidebar. A sentence you can hear without looking down.

---

## 4. When the walk goes wrong — ~90 seconds

**Deviation.** Leave the corridor and the sheet collapses to a countdown. Enter the **safety PIN 1234** and the walk continues. Enter the **duress PIN 9999** and the phone shows **Journey Paused — You’re Safe** full screen — while guardians still get the alert. Covert is the whole viewport. Dual PIN is the feature you demo last because it is the one people remember.

**Covert phrase.** Matched on the device. No GPS in localStorage. Pins and phrase stay off the disk that settings use.

**Emergency agent.** Sonnet 5.5, four strict tools, at most four turns: nearest haven, guardian notify, SMS or WhatsApp receipt, ERSS packet for a human to read. Haiku 5.5 classifies voice intent and moderates crowd reports. Fake call overlay if you need a reason to look at the phone.

**Guardian view.** Live position until you end the trip. Then: **Trip Ended Safely — Live Location Revoked.** Coordinates leave the durable store. The link dies. That is as important as the alert.

**Crowd reports.** Chip a hazard. Heat refreshes. Haiku moderates. This is a personal trip, not a public feed of embeddings or a global match matrix.

---

## 5. What else ships — ~40 seconds

- English and Hindi crisis copy
- Named guardians, not a raw number pad
- OSM 24×7 havens, not a hardcoded café
- Preference actually changes lighting and crowd weights
- PWA, so it feels like a phone app
- MCP server for `evaluate_route_safety`, corridor status, and nearest havens — same facts Claude is allowed to say
- Demo drawer only when `NEXT_PUBLIC_SAYAA_DEMO` is on. Production stays clean.

---

## 6. Live demo beats — ~90 seconds

Open https://sayaa.vercel.app.

1. Hauz Khas Metro to Safdarjung, 11:15 PM — or Indiranagar from the top bar.
2. Read Safest versus Fastest. Point at mean, CVaR, source label.
3. Start Simulated Walk. Hear the aide.
4. Inject 120 m deviation. Forty-five second countdown.
5. Show PIN 1234, then reset and show 9999 duress full screen.
6. Open Live Guardian Tab. End trip. Show **location revoked**.

If keys are unset on Vercel, say: “This is local-fallback. Same schema. Claude is the production path.”

In development, `Ctrl+Shift+D` opens the demo drawer. Default corridor is Hauz Khas Metro → Safdarjung Enclave at 11:15 PM. Switch to Indiranagar 100ft Rd → Domlur at 11:30 PM from the top bar.

---

## 7. Close — ~30 seconds

Sayaa is for the walk you already take. It scores the street before you step off the curb, stays quiet while you are on path, and lies on the screen if you are not safe to look scared.

Math does not invent. Claude does not dispatch. Guardians see you until you revoke them.

Sayaa. Nighttime walking safety for the last mile.

---

## Q&A one-liners

| Question | Answer |
|---|---|
| Do you call 112? | No. We prepare the packet. A human dials. |
| Why two models? | Haiku for voice and moderation. Sonnet for briefings and the tool runner. |
| Why not a chatbot? | A walk aide that can only repeat tool facts. |
| Where is GPS stored? | Durable server trip file. Never localStorage. Deleted on end trip. |
| What if Claude is down? | Schema-valid local-fallback. The map still scores. |
| Who sees the live link? | Named guardians you chose. The link dies when the trip ends. |

---

## Feature cheat sheet (for the presenter)

| Surface | What to say |
|---|---|
| Two-plane design | TypeScript owns geo and scores. Claude owns language. |
| Safest vs Fastest | Live Valhalla / OSRM, labeled source. |
| Safety index | Safetipin 9 parameters, Bayesian OSM, CVaR_15, 60/40 composite. |
| Route briefing | Claude Sonnet 5.5 structured parse. Hindi or English. |
| Walk aide | Short cue from tools only: facts, havens, setup. |
| Dead-man / lapse | Background sweeper escalates. Guardian GET is read-only. |
| Dual PIN | `1234` continue · `9999` covert duress + guardian alert. |
| Covert phrase | On-device match. Full-screen cover. |
| Fake call | A reason to look at the phone. |
| Emergency agent | Four tools, max four turns. No invented coordinates. |
| Guardians | Named contacts. Revocable `/track/[token]` link. |
| I’m Safe | Cancels an in-flight alert. Guardian sees continuing. |
| End trip | Location revoked. Coordinates deleted from the store. |
| Crowd reports | Moderated by Haiku. Heatmap updates. |
| Havens | OSM 24×7, not a hardcoded list. |
| i18n | English and Hindi crisis copy. |
| Fallback | Missing `ANTHROPIC_API_KEY` → schema-valid `local-fallback`. |
| MCP | Same safety facts Claude is allowed to name. |
| Not claimed | No police CAD submit. No auto-dispatch. |

---

## Click-by-click walkthrough (if you are sharing the screen)

1. Open the live app. Let the dark map load. Do not apologize for the wait.
2. Point at **Safest** and **Fastest**. Read duration, mean, tail. Name the source label.
3. Open the briefing. One sentence on why Safest is worth the extra minutes.
4. Confirm a named guardian is set. Start the walk.
5. Let the walk aide speak. Do not talk over it.
6. (Dev / demo flag) Inject 120 m deviation into the dark alley.
7. Countdown. Enter `1234`. “That is the safety PIN. The walk continues.”
8. Repeat deviation. Enter `9999`. “That is duress. The screen lies. Guardians still get the alert.”
9. Open the guardian tab. Show live position, then **End Trip Safely**.
10. Guardian lock screen: **Trip Ended Safely — Live Location Revoked.**
11. Close on the two-plane line: math does not invent, Claude does not dispatch.

---

*Sayaa does not submit an ERSS packet to a police CAD and does not auto-dispatch officers.*
