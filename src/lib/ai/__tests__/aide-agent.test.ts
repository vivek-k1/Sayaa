import { describe, expect, it } from "vitest";
import { composeLocalAide, type AideFacts } from "../aide-agent";

const facts: AideFacts = {
  moment: "depart",
  locale: "en",
  route: {
    label: "Safest",
    durationSec: 990,
    distanceM: 1400,
    darkStretchM: 0,
    confidence: "High Confidence",
    mean: 0.82,
    cvar15: 0.81,
    source: "valhalla",
  },
  deviationM: 0,
  guardianCount: 0,
  hasCallback: false,
  covert: false,
  reason: "",
  havens: [{ name: "Hauz Khas Metro Gate", kind: "Metro Gate", distanceM: 120, compass: "N" }],
};

describe("walk aide", () => {
  it("asks for a guardian before departure when none is saved", () => {
    const aide = composeLocalAide(facts);
    expect(aide.action).toBe("add_guardian");
    expect(aide.havenName).toBe("Hauz Khas Metro Gate");
    expect(aide.headline).toContain("guardian");
  });

  it("names the offset and the haven when the walker leaves the line", () => {
    const aide = composeLocalAide({ ...facts, moment: "walking", guardianCount: 1, deviationM: 80 });
    expect(aide.action).toBe("open_haven");
    expect(aide.headline).toContain("80 m");
    expect(aide.detail).toContain("Hauz Khas Metro Gate");
  });

  it("tells a guardian they place the 112 call", () => {
    const aide = composeLocalAide({ ...facts, moment: "guardian", covert: true });
    expect(aide.headline).toContain("quiet");
    expect(aide.detail).toContain("112");
    expect(aide.action).toBe("none");
  });
});
