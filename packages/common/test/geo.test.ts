import { describe, expect, it } from "vitest";
import { bearingDeg, circlePolygon, compassPoint, destinationPoint, haversineKm } from "../src";

const london = { lon: -0.1276, lat: 51.5072 };
const paris = { lon: 2.3522, lat: 48.8566 };
const pune = { lon: 73.8567, lat: 18.5204 };
const mumbai = { lon: 72.8777, lat: 19.076 };

describe("haversineKm", () => {
  it("measures real-world distances", () => {
    expect(haversineKm(london, paris)).toBeCloseTo(343.6, 0);
    expect(haversineKm(pune, mumbai)).toBeGreaterThan(115);
    expect(haversineKm(pune, mumbai)).toBeLessThan(125);
  });

  it("is zero for the same point and symmetric", () => {
    expect(haversineKm(pune, pune)).toBe(0);
    expect(haversineKm(london, paris)).toBeCloseTo(haversineKm(paris, london), 9);
  });
});

describe("bearing and compass points", () => {
  it("points the right way", () => {
    const origin = { lon: 0, lat: 0 };
    expect(bearingDeg(origin, { lon: 0, lat: 1 })).toBeCloseTo(0, 5); // north
    expect(bearingDeg(origin, { lon: 1, lat: 0 })).toBeCloseTo(90, 5); // east
    expect(bearingDeg(origin, { lon: 0, lat: -1 })).toBeCloseTo(180, 5); // south
    expect(bearingDeg(origin, { lon: -1, lat: 0 })).toBeCloseTo(270, 5); // west
  });

  it("rounds degrees to 8 compass points", () => {
    expect(compassPoint(0)).toBe("N");
    expect(compassPoint(44)).toBe("NE");
    expect(compassPoint(90)).toBe("E");
    expect(compassPoint(200)).toBe("S");
    expect(compassPoint(337)).toBe("NW");
    expect(compassPoint(359)).toBe("N");
    expect(compassPoint(-90)).toBe("W");
  });

  it("Mumbai is roughly north-west of Pune", () => {
    expect(compassPoint(bearingDeg(pune, mumbai))).toBe("NW");
  });
});

describe("circlePolygon", () => {
  it("makes a closed ring with every point at the radius", () => {
    const ring = circlePolygon(pune, 200, 32);

    expect(ring).toHaveLength(33);
    expect(ring[0]).toEqual(ring[32]);
    for (const [lon, lat] of ring) {
      expect(haversineKm(pune, { lon, lat })).toBeCloseTo(200, 3);
    }
  });

  it("destinationPoint keeps longitude in -180..180 across the date line", () => {
    const fiji = { lon: 179.5, lat: -17 };
    const east = destinationPoint(fiji, 90, 200);
    expect(east.lon).toBeLessThan(-178);
    expect(east.lon).toBeGreaterThanOrEqual(-180);
  });
});
