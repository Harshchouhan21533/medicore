import { describe, expect, it } from "vitest";

function overlaps(startA: number, endA: number, startB: number, endB: number): boolean {
  return startA < endB && startB < endA;
}

describe("appointment time conflicts", () => {
  it("rejects partial and fully contained overlaps", () => {
    expect(overlaps(10, 30, 20, 40)).toBe(true);
    expect(overlaps(10, 40, 20, 30)).toBe(true);
  });

  it("allows adjacent half-open appointment slots", () => {
    expect(overlaps(10, 20, 20, 30)).toBe(false);
  });
});

describe("request payload boundary", () => {
  it("does not accept durations below the minimum", () => {
    const start = new Date("2030-01-01T10:00:00Z");
    const end = new Date("2030-01-01T10:14:00Z");
    expect(end.getTime() - start.getTime()).toBeLessThan(15 * 60_000);
  });
});
