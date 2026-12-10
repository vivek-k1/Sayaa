export function formatMeters(meters: number): string {
  if (!Number.isFinite(meters)) return "—";
  if (Math.abs(meters) < 950) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatMinutes(seconds: number): string {
  if (!Number.isFinite(seconds)) return "—";
  const minutes = Math.max(0.5, Math.round((seconds / 60) * 2) / 2);
  return Number.isInteger(minutes) ? `${minutes} min` : `${minutes.toFixed(1)} min`;
}

export function formatScore100(score01: number): string {
  return String(Math.round(score01 * 100));
}

export function formatClock(totalSeconds: number): string {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  const remain = seconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remain).padStart(2, "0")}`;
}
