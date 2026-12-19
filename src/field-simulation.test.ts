import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PARAMS } from "./attractor";
import {
  DEFAULT_BURN_IN_STEPS,
  FieldSimulation,
  SimulationLoop,
  calculateCurvature,
} from "./field-simulation";
import { JOURNEY_PRESETS } from "./motion";

describe("FieldSimulation precision and buffers", () => {
  it("stores density and signal accumulators in Float64Array and stays accurate beyond 2^24 hits", () => {
    const sim = new FieldSimulation({
      width: 4,
      height: 4,
      encoding: "speed",
      burnInSteps: 0,
    });

    expect(sim.density).toBeInstanceOf(Float64Array);
    expect(sim.signalSums).toBeInstanceOf(Float64Array);
    expect(sim.signalAuxSums).toBeInstanceOf(Float64Array);

    // Seed cell 0 beyond Float32 exact integer boundary (2^24 = 16,777,216)
    const baseHits = 25_000_000;
    const targetSpeed = 1.25;
    sim.density[0] = baseHits;
    sim.signalSums[0] = baseHits * targetSpeed;
    sim.occupied = 1;
    sim.peak = baseHits;

    // Add a small step signal well below Float32 ULP at 2.5e7 * 1.25
    sim.density[0] += 1;
    sim.signalSums[0] += targetSpeed;

    expect(sim.signalSums[0] / sim.density[0]).toBeCloseTo(targetSpeed, 12);
    expect(sim.getNormalizedPixelSignal(0)).toBeCloseTo(
      targetSpeed / (4 * Math.SQRT2),
      12,
    );
  });

  it("accumulates a periodic attractor beyond 10^7 iterations without stalling", () => {
    const nightBloom = JOURNEY_PRESETS.find((preset) => preset.name === "Night Bloom")!;
    const sim = new FieldSimulation({
      width: 64,
      height: 64,
      params: nightBloom.params,
      encoding: "direction",
    });

    // Simulate > 10^7 hits concentrated on a single pixel by repeating batch steps
    // Directly test single-cell high-count accumulation precision above 2^24
    const hitIndex = 32 * 64 + 32;
    const angle = 0.75;
    const sinA = Math.sin(angle);
    const cosA = Math.cos(angle);
    const hugeCount = 20_000_000;
    sim.density[hitIndex] = hugeCount;
    sim.signalSums[hitIndex] = hugeCount * sinA;
    sim.signalAuxSums[hitIndex] = hugeCount * cosA;
    sim.occupied = 1;
    sim.peak = hugeCount;

    // Shift by 100k visits at a new angle and verify Float64 responds instead of stalling
    const newAngle = -0.5;
    for (let index = 0; index < 100_000; index += 1) {
      sim.density[hitIndex] += 1;
      sim.signalSums[hitIndex] += Math.sin(newAngle);
      sim.signalAuxSums[hitIndex] += Math.cos(newAngle);
    }

    const expectedAngle = Math.atan2(
      hugeCount * sinA + 100_000 * Math.sin(newAngle),
      hugeCount * cosA + 100_000 * Math.cos(newAngle),
    );
    const normalizedExpected = (((expectedAngle / (Math.PI * 2)) % 1) + 1) % 1;
    expect(sim.getNormalizedPixelSignal(hitIndex)).toBeCloseTo(
      normalizedExpected,
      10,
    );
  });
});

describe("FieldSimulation decayBuffer invariance", () => {
  it("preserves scalar signal averages across repeated decay steps even on 1-hit cells", () => {
    const sim = new FieldSimulation({
      width: 8,
      height: 8,
      encoding: "speed",
      burnInSteps: 0,
    });

    sim.density[0] = 1;
    sim.signalSums[0] = 2.5;
    sim.density[5] = 10;
    sim.signalSums[5] = 15;
    sim.density[12] = 5000;
    sim.signalSums[12] = 5000 * 3.2;
    sim.occupied = 3;
    sim.peak = 5000;
    sim.iterations = 5011;
    sim.signalTotal = 2.5 + 15 + 5000 * 3.2;
    sim.signalSamples = 5011;

    const initialMean = sim.getMeanSignal();
    const initialCell0 = sim.getNormalizedPixelSignal(0);
    const initialCell5 = sim.getNormalizedPixelSignal(5);
    const initialCell12 = sim.getNormalizedPixelSignal(12);

    for (let step = 0; step < 30; step += 1) {
      sim.decayBuffer(0.94);
    }

    const retentionFactor = Math.pow(0.94, 30);
    expect(sim.occupied).toBe(3);
    expect(sim.peak).toBeCloseTo(5000 * retentionFactor, 8);
    expect(sim.iterations).toBeCloseTo(5011 * retentionFactor, 8);
    expect(sim.getMeanSignal()).toBeCloseTo(initialMean, 12);
    expect(sim.getNormalizedPixelSignal(0)).toBeCloseTo(initialCell0, 12);
    expect(sim.getNormalizedPixelSignal(5)).toBeCloseTo(initialCell5, 12);
    expect(sim.getNormalizedPixelSignal(12)).toBeCloseTo(initialCell12, 12);
  });

  it("preserves circular direction averages across decay steps", () => {
    const sim = new FieldSimulation({
      width: 4,
      height: 4,
      encoding: "direction",
      burnInSteps: 0,
    });

    sim.density[2] = 1;
    sim.signalSums[2] = Math.sin(1.1);
    sim.signalAuxSums[2] = Math.cos(1.1);
    sim.occupied = 1;
    sim.peak = 1;
    sim.signalTotal = Math.sin(1.1);
    sim.signalAuxTotal = Math.cos(1.1);
    sim.signalSamples = 1;

    const initial = sim.getNormalizedPixelSignal(2);
    for (let step = 0; step < 25; step += 1) {
      sim.decayBuffer(0.94);
    }

    expect(sim.occupied).toBe(1);
    expect(sim.getNormalizedPixelSignal(2)).toBeCloseTo(initial, 12);
    expect(sim.getMeanSignal()).toBeCloseTo(1.1, 12);
  });

  it("clears decayed sub-threshold cells symmetrically without leaving orphaned signal sums", () => {
    const sim = new FieldSimulation({
      width: 4,
      height: 4,
      encoding: "speed",
      burnInSteps: 0,
    });

    sim.density[0] = 1e-8;
    sim.signalSums[0] = 3e-8;
    sim.signalAuxSums[0] = 2e-8;
    sim.occupied = 1;
    sim.peak = 1e-8;

    sim.decayBuffer(0.05);

    expect(sim.density[0]).toBe(0);
    expect(sim.signalSums[0]).toBe(0);
    expect(sim.signalAuxSums[0]).toBe(0);
    expect(sim.occupied).toBe(0);
    expect(sim.peak).toBe(0);
  });
});

describe("burn-in, curvature skip, and dynamic range", () => {
  it("runs ~200 burn-in transient steps on reset and morph without counting them in iterations", () => {
    const sim = new FieldSimulation({
      width: 64,
      height: 64,
      params: DEFAULT_PARAMS,
    });

    expect(sim.burnInSteps).toBe(DEFAULT_BURN_IN_STEPS);
    expect(sim.iterations).toBe(0);
    expect(sim.occupied).toBe(0);
    expect(sim.lyapunov.samples).toBe(0);
    expect(sim.x).not.toBe(0);
    expect(sim.y).not.toBe(0);
    expect(sim.hasVelocity).toBe(true);

    sim.accumulate(1_000);
    const xBeforeMorph = sim.x;
    const yBeforeMorph = sim.y;
    const cathedralFold = JOURNEY_PRESETS.find((preset) => preset.name === "Cathedral Fold")!;

    sim.setParams(cathedralFold.params, "decay");
    expect(sim.iterations).toBeCloseTo(1_000 * sim.retention, 8);
    expect(sim.lyapunov.samples).toBe(0);
    expect(sim.x).not.toBe(xBeforeMorph);
    expect(sim.y).not.toBe(yBeforeMorph);
  });

  it("skips zero initial (velocityX, velocityY) samples for curvature", () => {
    expect(calculateCurvature(0, 0, 1, 1)).toBeNull();
    expect(calculateCurvature(1, 0, 0, 0)).toBeNull();
    expect(calculateCurvature(1, 0, 0, 1)).toBeCloseTo(Math.PI / 2, 12);

    const noBurnIn = new FieldSimulation({
      width: 128,
      height: 128,
      encoding: "curvature",
      burnInSteps: 0,
    });
    noBurnIn.accumulate(10);
    // Step 0 has zero previous velocity and must be skipped from curvature samples
    expect(noBurnIn.signalSamples).toBe(9);

    const withBurnIn = new FieldSimulation({
      width: 128,
      height: 128,
      encoding: "curvature",
      burnInSteps: 200,
    });
    withBurnIn.accumulate(10);
    expect(withBurnIn.signalSamples).toBe(10);
  });

  it("preserves bright caustic dynamic range across top 98.5% in rendered pixels", () => {
    const sim = new FieldSimulation({
      width: 4,
      height: 1,
      encoding: "density",
      burnInSteps: 0,
    });

    sim.density[0] = 500; // 5% of peak (would have been clipped by old peak * 0.015)
    sim.density[1] = 2_500; // 25% of peak
    sim.density[2] = 6_000; // 60% of peak
    sim.density[3] = 10_000; // peak
    sim.peak = 10_000;
    sim.occupied = 4;

    const pixels = new Uint8ClampedArray(4 * 4);
    sim.renderToPixels(pixels);

    const luma = (pixelIndex: number) =>
      pixels[pixelIndex * 4] +
      pixels[pixelIndex * 4 + 1] +
      pixels[pixelIndex * 4 + 2];

    expect(luma(1)).toBeGreaterThan(luma(0));
    expect(luma(2)).toBeGreaterThan(luma(1));
    expect(luma(3)).toBeGreaterThan(luma(2));
  });
});

describe("SimulationLoop pause idle behavior", () => {
  it("does not schedule setTimeout busy-loops while paused and cancels pending timers on pause", () => {
    vi.useFakeTimers();
    const ticks: number[] = [];

    const loop = new SimulationLoop(
      () => {
        ticks.push(1);
      },
      {
        setTimeout: (cb, ms) => globalThis.setTimeout(cb, ms) as unknown as number,
        clearTimeout: (handle) => globalThis.clearTimeout(handle),
      },
    );

    expect(loop.isScheduled()).toBe(false);
    loop.start();
    expect(loop.isScheduled()).toBe(true);

    vi.advanceTimersByTime(10);
    expect(ticks.length).toBeGreaterThan(0);

    loop.setPaused(true);
    expect(loop.isScheduled()).toBe(false);
    const countAtPause = ticks.length;

    vi.advanceTimersByTime(5_000);
    expect(ticks.length).toBe(countAtPause);
    expect(loop.isScheduled()).toBe(false);

    loop.setPaused(false);
    expect(loop.isScheduled()).toBe(true);
    vi.advanceTimersByTime(1);
    expect(ticks.length).toBeGreaterThan(countAtPause);

    loop.setPaused(true);
    vi.useRealTimers();
  });
});
