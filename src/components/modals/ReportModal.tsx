"use client";

import { useState } from "react";
import { useSayaa } from "@/components/state/SayaaProvider";

const CHIPS = [
  { id: "lighting", label: "Lighting" },
  { id: "crowd", label: "Crowd" },
  { id: "obstruction", label: "Blocked path" },
  { id: "reassurance", label: "Feels staffed" },
];

export function ReportModal() {
  const { reportOpen, setReportOpen, position, corridorId, brief, setDemoOpen, refreshHeat } = useSayaa();
  const [chip, setChip] = useState("lighting");
  const [text, setText] = useState("");
  const [result, setResult] = useState<string>("");
  const [busy, setBusy] = useState(false);
  if (!reportOpen) return null;

  const submit = async () => {
    if (!position) return;
    setBusy(true);
    const note = text.trim() || `${chip} condition on this block.`;
    const response = await fetch("/api/reports/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ corridorId, lat: position.lat, lng: position.lng, text: note, chip }),
    });
    const payload = (await response.json()) as {
      accepted: boolean;
      redactedText: string;
      h3Res9: string;
      rejectionReason: string | null;
      mode: string;
      model: string;
    };
    setResult(
      payload.accepted
        ? `Published at H3 res 9 ${payload.h3Res9}. “${payload.redactedText}” (${payload.mode === "claude" ? "Haiku 5.5" : "local redaction"}). Exact pin discarded.`
        : payload.rejectionReason ?? "Not published.",
    );
    if (payload.accepted) await refreshHeat();
    if (brief && payload.mode === "claude") {
      setDemoOpen(false);
    }
    setBusy(false);
  };

  return (
    <div className="overlay" role="presentation">
      <section className="modal" role="dialog" aria-labelledby="report-title">
        <h2 id="report-title">Report street condition</h2>
        <div className="chips">
          {CHIPS.map((item) => (
            <button key={item.id} className={chip === item.id ? "pill on" : "pill"} type="button" onClick={() => setChip(item.id)}>
              {item.label}
            </button>
          ))}
        </div>
        <textarea value={text} onChange={(event) => setText(event.target.value)} placeholder="Optional detail. Names and phone numbers are stripped." />
        <div className="thumb">
          <button className="primary" type="button" disabled={busy || !position} onClick={() => void submit()}>
            {busy ? "Checking" : "Send report"}
          </button>
          <button className="ghost" type="button" onClick={() => { setReportOpen(false); setResult(""); }}>Close</button>
        </div>
        {result && <p>{result}</p>}
      </section>
    </div>
  );
}
