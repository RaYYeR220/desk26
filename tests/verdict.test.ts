import { describe, expect, it } from "vitest";
import { fromChecks } from "../server/verdict.ts";

describe("turning the marker's checks into a verdict", () => {
  it("keeps the right specific with nothing wrong", () => {
    expect(fromChecks({ specific: 0.93, contradicts: 0.04, direction: 0.97 }).verdict).toBe("kept");
  });

  it("fades a confident wrong specific even when it points the right way", () => {
    const v = fromChecks({ specific: 0.08, contradicts: 0.91, direction: 0.8 });
    expect(v.verdict).toBe("faded");
    expect(v.probabilities.faded).toBeGreaterThan(0.8);
  });

  it("gives partly for the right direction without the specific", () => {
    expect(fromChecks({ specific: 0.12, contradicts: 0.06, direction: 0.88 }).verdict).toBe("partly");
  });

  it("gives partly for the right specific hedged with a wrong one", () => {
    expect(fromChecks({ specific: 0.85, contradicts: 0.8, direction: 0.9 }).verdict).toBe("partly");
  });

  it("fades an answer about something else, and anything unsure of the specific is not kept", () => {
    expect(fromChecks({ specific: 0.02, contradicts: 0.1, direction: 0.05 }).verdict).toBe("faded");
    expect(fromChecks({ specific: 0.76, contradicts: 0.02, direction: 1 }).verdict).toBe("partly");
  });

  it("lets a doubtful contradiction stay partly when the answer points the right way", () => {
    expect(fromChecks({ specific: 0.04, contradicts: 0.58, direction: 0.76 }).verdict).toBe("partly");
    expect(fromChecks({ specific: 0.04, contradicts: 0.8, direction: 0.76 }).verdict).toBe("faded");
  });

  it("returns probabilities that add up to one", () => {
    const { probabilities } = fromChecks({ specific: 0.37, contradicts: 0.42, direction: 0.66 });
    expect(probabilities.kept + probabilities.partly + probabilities.faded).toBeCloseTo(1, 1);
  });
});
