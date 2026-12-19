import { describe, expect, it } from "vitest";
import {
  DEFAULT_PARAMS,
  estimateLyapunovSpectrum,
  iteratePoint,
  jacobianAttractor,
  kaplanYorkeDimension,
  stepAttractor,
} from "./attractor";
import { JOURNEY_PRESETS } from "./motion";

describe("stepAttractor", () => {
  it("applies the supplied equations to the origin", () => {
    expect(stepAttractor({ x: 0, y: 0 }, DEFAULT_PARAMS)).toEqual({
      x: -1,
      y: -1,
    });
  });

  it("matches the second supplied-equation iteration", () => {
    const result = stepAttractor({ x: -1, y: -1 }, DEFAULT_PARAMS);

    expect(result.x).toBeCloseTo(-1.028944, 5);
    expect(result.y).toBeCloseTo(-0.799619, 5);
  });
});

describe("iteratePoint", () => {
  it("keeps the supplied attractor finite and bounded over a long run", () => {
    let point = { x: 0, y: 0 };

    for (let index = 0; index < 100_000; index += 1) {
      point = iteratePoint(point, DEFAULT_PARAMS);
      expect(Number.isFinite(point.x)).toBe(true);
      expect(Number.isFinite(point.y)).toBe(true);
      expect(Math.abs(point.x)).toBeLessThanOrEqual(2);
      expect(Math.abs(point.y)).toBeLessThanOrEqual(2);
    }
  });
});

describe("jacobianAttractor", () => {
  it("matches central finite differences across parameter presets and sample points", () => {
    const epsilon = 1e-7;
    const samplePoints = [
      { x: 0, y: 0 },
      { x: 0.37, y: -0.82 },
      { x: -1.45, y: 1.19 },
    ];

    for (const preset of JOURNEY_PRESETS) {
      for (const point of samplePoints) {
        const analytical = jacobianAttractor(point, preset.params);
        const dxPlus = stepAttractor({ x: point.x + epsilon, y: point.y }, preset.params);
        const dxMinus = stepAttractor({ x: point.x - epsilon, y: point.y }, preset.params);
        const dyPlus = stepAttractor({ x: point.x, y: point.y + epsilon }, preset.params);
        const dyMinus = stepAttractor({ x: point.x, y: point.y - epsilon }, preset.params);

        expect(analytical.j00).toBeCloseTo((dxPlus.x - dxMinus.x) / (2 * epsilon), 7);
        expect(analytical.j01).toBeCloseTo((dyPlus.x - dyMinus.x) / (2 * epsilon), 7);
        expect(analytical.j10).toBeCloseTo((dxPlus.y - dxMinus.y) / (2 * epsilon), 7);
        expect(analytical.j11).toBeCloseTo((dyPlus.y - dyMinus.y) / (2 * epsilon), 7);
      }
    }
  });
});

describe("kaplanYorkeDimension", () => {
  it("handles contracting, fractal, space-filling, neutral, and non-finite inputs", () => {
    expect(kaplanYorkeDimension(-0.2, -0.5)).toBe(0);
    expect(kaplanYorkeDimension(0, -0.5)).toBe(1);
    expect(kaplanYorkeDimension(0.3, -0.8)).toBeCloseTo(1.375, 10);
    expect(kaplanYorkeDimension(-0.8, 0.3)).toBeCloseTo(1.375, 10);
    expect(kaplanYorkeDimension(0.4, -0.3)).toBe(2);
    expect(kaplanYorkeDimension(0, 0)).toBe(2);
    expect(kaplanYorkeDimension(Number.NaN, -0.5)).toBe(0);
  });
});

describe("estimateLyapunovSpectrum", () => {
  it("reports positive leading exponent and fractal dimension on chaotic Orbital Lace", () => {
    const orbitalLace = JOURNEY_PRESETS.find((preset) => preset.name === "Orbital Lace")!;
    const spectrum = estimateLyapunovSpectrum(orbitalLace.params, {
      burnIn: 1_000,
      steps: 40_000,
    });

    expect(spectrum.lambda1).toBeGreaterThan(0.2);
    expect(spectrum.lambda2).toBeLessThan(-0.5);
    expect(spectrum.lambda1).toBeGreaterThanOrEqual(spectrum.lambda2);
    expect(spectrum.kaplanYorkeDimension).toBeGreaterThan(1);
    expect(spectrum.kaplanYorkeDimension).toBeLessThan(2);
    expect(spectrum.kaplanYorkeDimension).toBeCloseTo(1.41, 1);
  });

  it("caps Kaplan-Yorke dimension at 2 when sum of exponents is non-negative", () => {
    const cathedralFold = JOURNEY_PRESETS.find((preset) => preset.name === "Cathedral Fold")!;
    const spectrum = estimateLyapunovSpectrum(cathedralFold.params, {
      burnIn: 1_000,
      steps: 40_000,
    });

    expect(spectrum.lambda1).toBeGreaterThan(0.3);
    expect(spectrum.lambda1 + spectrum.lambda2).toBeGreaterThanOrEqual(0);
    expect(spectrum.kaplanYorkeDimension).toBe(2);
  });

  it("matches analytical eigenvalues on the periodic fixed point Night Bloom", () => {
    const nightBloom = JOURNEY_PRESETS.find((preset) => preset.name === "Night Bloom")!;
    let point = { x: 0, y: 0 };
    for (let index = 0; index < 2_000; index += 1) {
      point = stepAttractor(point, nightBloom.params);
    }
    const j = jacobianAttractor(point, nightBloom.params);
    const det = j.j00 * j.j11 - j.j01 * j.j10;
    const expectedLambda = 0.5 * Math.log(Math.abs(det));

    const spectrum = estimateLyapunovSpectrum(nightBloom.params, {
      burnIn: 1_000,
      steps: 20_000,
    });

    expect(spectrum.lambda1).toBeLessThan(0);
    expect(spectrum.lambda2).toBeLessThan(0);
    expect(spectrum.lambda1).toBeGreaterThanOrEqual(spectrum.lambda2);
    expect(spectrum.lambda1).toBeCloseTo(expectedLambda, 2);
    expect(spectrum.lambda2).toBeCloseTo(expectedLambda, 2);
    expect(spectrum.kaplanYorkeDimension).toBe(0);
  });

  it("stays finite when the Jacobian is identically singular", () => {
    const spectrum = estimateLyapunovSpectrum(
      { a: 0, b: 0, c: 0, d: 0 },
      { burnIn: 10, steps: 200 },
    );

    expect(Number.isFinite(spectrum.lambda1)).toBe(true);
    expect(Number.isFinite(spectrum.lambda2)).toBe(true);
    expect(spectrum.lambda1).toBeLessThan(0);
    expect(spectrum.kaplanYorkeDimension).toBe(0);
  });
});
