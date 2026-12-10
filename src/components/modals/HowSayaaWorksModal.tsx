"use client";

import { useSayaa } from "@/components/state/SayaaProvider";

export function HowSayaaWorksModal() {
  const { howOpen, setHowOpen } = useSayaa();
  if (!howOpen) return null;
  return (
    <div className="overlay" role="presentation">
      <aside className="drawer" role="dialog" aria-labelledby="how-title">
        <h2 id="how-title">How Sayaa works</h2>
        <p>Routes are scored in TypeScript before any model sees them. Claude explains the tradeoff. It does not invent the map.</p>
        <h3>Safetipin, nine ways</h3>
        <p>Lighting, openness, visibility, crowd, security, walkpath, public transport, gender presence, and feeling. Each hex is shrunk toward neutral when OpenStreetMap coverage is thin, so a sparse lane reads as Limited OSM Data rather than a false certainty.</p>
        <h3>Why the average is not enough</h3>
        <p>CVaR_15 is the length-weighted mean of the worst 15% of the walk. A 250 m unlit cut-through can sit inside a route whose overall average still looks fine. The safest card is the one with the better tail, even when it costs about 3.5 minutes.</p>
        <h3>Reports</h3>
        <p>A fresh unverified report can move a score by about 38%, then fades: 6 hours for a passing threat, a week for a broken light, 4 hours for a positive check-in. Public heat is aggregated to H3 resolution 9. Counts under 3 are hidden. The exact pin is discarded.</p>
        <h3>Duress PIN</h3>
        <p>The safety PIN clears a check-in. The duress PIN leaves the screen on “Journey Paused — You’re Safe” and still notifies guardians. There is no siren and no red state on that screen.</p>
        <h3>112</h3>
        <p>Sayaa does not dispatch police. Guardians get a revocable live link. You, or they, can dial 112 and read the ERSS 2.0 packet aloud. The link dies when the trip ends.</p>
        <button className="primary" type="button" onClick={() => setHowOpen(false)}>Close</button>
      </aside>
    </div>
  );
}
