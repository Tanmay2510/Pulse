import { describe, expect, it } from "vitest";
import { atLeast, quakeSeverity } from "../src";

describe("quakeSeverity", () => {
  it("follows the 5-level scale at its edges", () => {
    expect(quakeSeverity(2.9)).toBe("info");
    expect(quakeSeverity(3.0)).toBe("minor");
    expect(quakeSeverity(4.4)).toBe("minor");
    expect(quakeSeverity(4.5)).toBe("moderate");
    expect(quakeSeverity(5.9)).toBe("moderate");
    expect(quakeSeverity(6.0)).toBe("severe");
    expect(quakeSeverity(6.9)).toBe("severe");
    expect(quakeSeverity(7.0)).toBe("extreme");
    expect(quakeSeverity(9.1)).toBe("extreme");
  });

  it("treats a missing magnitude as info", () => {
    expect(quakeSeverity(null)).toBe("info");
    expect(quakeSeverity(undefined)).toBe("info");
  });

  it("compares severities", () => {
    expect(atLeast("severe", "moderate")).toBe(true);
    expect(atLeast("minor", "moderate")).toBe(false);
    expect(atLeast("moderate", "moderate")).toBe(true);
  });
});
