/** Demo injection stays off production builds unless NEXT_PUBLIC_SAYAA_DEMO=1. */
export function demoEnabled(): boolean {
  return process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_SAYAA_DEMO === "1";
}
