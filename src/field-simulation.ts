import type { AttractorParams, LyapunovSpectrum } from "./attractor";
import { DEFAULT_PARAMS, LyapunovTracker } from "./attractor";
import type { FieldEncoding } from "./density";
import {
  colorizeField,
  computeDisplayPeak,
  normalizeDensity,
  normalizeSignal,
  toneMapDensity,
} from "./density";

export const DEFAULT_BATCH_SIZE = 120_000;
export const DEFAULT_BURN_IN_STEPS = 200;
export const DEFAULT_RETENTION = 0.94;
export const WORLD_SPAN = 4.3;
const MIN_CELL_WEIGHT = 1e-9;

export type SimulationStats = {
  iterations: number;
  peak: number;
  rate: number;
  paused: boolean;
  coverage: number;
  meanSignal: number;
  lyapunov1: number | null;
  lyapunov2: number | null;
  kaplanYorkeDimension: number | null;
  lyapunovSamples: number;
};

export type FieldSimulationOptions = {
  width?: number;
  height?: number;
  params?: AttractorParams;
  encoding?: FieldEncoding;
  burnInSteps?: number;
  retention?: number;
};

export function calculateCurvature(
  velocityX: number,
  velocityY: number,
  nextVelocityX: number,
  nextVelocityY: number,
): number | null {
  if (
    (velocityX === 0 && velocityY === 0) ||
    (nextVelocityX === 0 && nextVelocityY === 0)
  ) {
    return null;
  }

  const cross = velocityX * nextVelocityY - velocityY * nextVelocityX;
  const dot = velocityX * nextVelocityX + velocityY * nextVelocityY;
  return Math.atan2(cross, dot);
}

export class FieldSimulation {
  width = 0;
  height = 0;
  density = new Float64Array(0);
  signalSums = new Float64Array(0);
  signalAuxSums = new Float64Array(0);
  x = 0;
  y = 0;
  velocityX = 0;
  velocityY = 0;
  hasVelocity = false;
  peak = 0;
  occupied = 0;
  iterations = 0;
  signalTotal = 0;
  signalAuxTotal = 0;
  signalSamples = 0;
  encoding: FieldEncoding;
  params: AttractorParams;
  readonly burnInSteps: number;
  readonly retention: number;
  readonly lyapunov = new LyapunovTracker();

  constructor(options: FieldSimulationOptions = {}) {
    this.params = { ...(options.params ?? DEFAULT_PARAMS) };
    this.encoding = options.encoding ?? "density";
    this.burnInSteps = Math.max(0, Math.floor(options.burnInSteps ?? DEFAULT_BURN_IN_STEPS));
    this.retention = options.retention ?? DEFAULT_RETENTION;
    if (options.width !== undefined && options.height !== undefined) {
      this.resize(options.width, options.height);
    }
  }

  resize(nextWidth: number, nextHeight: number): void {
    this.width = Math.max(1, Math.floor(nextWidth));
    this.height = Math.max(1, Math.floor(nextHeight));
    this.reset();
  }

  reset(): void {
    const size = this.width * this.height;
    this.density = new Float64Array(size);
    this.signalSums = new Float64Array(size);
    this.signalAuxSums = new Float64Array(size);
    this.x = 0;
    this.y = 0;
    this.velocityX = 0;
    this.velocityY = 0;
    this.hasVelocity = false;
    this.peak = 0;
    this.occupied = 0;
    this.iterations = 0;
    this.signalTotal = 0;
    this.signalAuxTotal = 0;
    this.signalSamples = 0;
    this.lyapunov.reset(false);
    this.burnIn(this.burnInSteps);
  }

  setParams(
    nextParams: AttractorParams,
    transition: "reset" | "decay" = "reset",
  ): void {
    this.params = { ...nextParams };
    if (transition === "decay") {
      this.decayBuffer(this.retention);
      this.burnIn(this.burnInSteps);
      this.lyapunov.reset(true);
    } else {
      this.reset();
    }
  }

  setEncoding(nextEncoding: FieldEncoding): void {
    this.encoding = nextEncoding;
    this.reset();
  }

  burnIn(steps = this.burnInSteps): void {
    const { a, b, c, d } = this.params;
    for (let index = 0; index < steps; index += 1) {
      const nextX = Math.sin(a * this.y) - Math.cos(b * this.x);
      const nextY = Math.sin(c * this.x) - Math.cos(d * this.y);

      if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) {
        this.x = 0;
        this.y = 0;
        this.velocityX = 0;
        this.velocityY = 0;
        this.hasVelocity = false;
        this.lyapunov.resetBasis();
        continue;
      }

      this.lyapunov.step(this.x, this.y, this.params, false);
      const nextVelocityX = nextX - this.x;
      const nextVelocityY = nextY - this.y;
      this.x = nextX;
      this.y = nextY;
      this.velocityX = nextVelocityX;
      this.velocityY = nextVelocityY;
      this.hasVelocity = nextVelocityX !== 0 || nextVelocityY !== 0;
    }
  }

  decayBuffer(retention = this.retention): void {
    if (retention <= 0 || !Number.isFinite(retention)) {
      this.density.fill(0);
      this.signalSums.fill(0);
      this.signalAuxSums.fill(0);
      this.peak = 0;
      this.occupied = 0;
      this.iterations = 0;
      this.signalTotal = 0;
      this.signalAuxTotal = 0;
      this.signalSamples = 0;
      return;
    }

    let nextPeak = 0;
    let nextOccupied = 0;

    for (let index = 0; index < this.density.length; index += 1) {
      const value = this.density[index] * retention;
      if (value > MIN_CELL_WEIGHT && Number.isFinite(value)) {
        this.density[index] = value;
        this.signalSums[index] *= retention;
        this.signalAuxSums[index] *= retention;
        nextOccupied += 1;
        if (value > nextPeak) {
          nextPeak = value;
        }
      } else {
        this.density[index] = 0;
        this.signalSums[index] = 0;
        this.signalAuxSums[index] = 0;
      }
    }

    this.peak = nextPeak;
    this.occupied = nextOccupied;
    this.iterations *= retention;
    if (nextOccupied === 0 && this.density.length > 0) {
      this.signalTotal = 0;
      this.signalAuxTotal = 0;
      this.signalSamples = 0;
    } else {
      this.signalTotal *= retention;
      this.signalAuxTotal *= retention;
      this.signalSamples *= retention;
    }
  }

  accumulate(steps = DEFAULT_BATCH_SIZE): void {
    if (this.width <= 0 || this.height <= 0 || steps <= 0) {
      return;
    }

    const scale = Math.min(this.width, this.height) / WORLD_SPAN;
    const offsetX = this.width / 2;
    const offsetY = this.height / 2;
    const { a, b, c, d } = this.params;

    for (let index = 0; index < steps; index += 1) {
      const nextX = Math.sin(a * this.y) - Math.cos(b * this.x);
      const nextY = Math.sin(c * this.x) - Math.cos(d * this.y);

      if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) {
        this.x = 0;
        this.y = 0;
        this.velocityX = 0;
        this.velocityY = 0;
        this.hasVelocity = false;
        this.lyapunov.resetBasis();
        continue;
      }

      this.lyapunov.step(this.x, this.y, this.params, true);
      const nextVelocityX = nextX - this.x;
      const nextVelocityY = nextY - this.y;
      const signal = this.calculateSignal(nextVelocityX, nextVelocityY);
      this.x = nextX;
      this.y = nextY;
      this.velocityX = nextVelocityX;
      this.velocityY = nextVelocityY;
      this.hasVelocity = nextVelocityX !== 0 || nextVelocityY !== 0;

      const pixelX = Math.floor(offsetX + this.x * scale);
      const pixelY = Math.floor(offsetY - this.y * scale);

      if (pixelX >= 0 && pixelX < this.width && pixelY >= 0 && pixelY < this.height) {
        const densityIndex = pixelY * this.width + pixelX;
        const previous = this.density[densityIndex];
        const value = previous + 1;
        if (previous === 0) {
          this.occupied += 1;
        }
        this.density[densityIndex] = value;
        if (signal !== null) {
          this.accumulateSignal(densityIndex, signal);
        }
        if (value > this.peak) {
          this.peak = value;
        }
      }
    }

    this.iterations += steps;
  }

  renderToPixels(pixels: Uint8ClampedArray): void {
    const displayPeak = computeDisplayPeak(this.peak);

    for (let index = 0; index < this.density.length; index += 1) {
      const normalized = normalizeDensity(this.density[index], displayPeak);
      const visibleDensity = toneMapDensity(normalized);
      const normalizedSignal = this.getNormalizedPixelSignal(index);
      const color = colorizeField(visibleDensity, normalizedSignal, this.encoding);
      const pixelIndex = index * 4;
      pixels[pixelIndex] = color[0];
      pixels[pixelIndex + 1] = color[1];
      pixels[pixelIndex + 2] = color[2];
      pixels[pixelIndex + 3] = color[3];
    }
  }

  getNormalizedPixelSignal(index: number): number {
    const weight = this.density[index];
    if (this.encoding === "density" || weight <= 0) {
      return 0;
    }

    if (this.encoding === "direction") {
      const angle = Math.atan2(this.signalSums[index], this.signalAuxSums[index]);
      return normalizeSignal("direction", angle);
    }

    return normalizeSignal(this.encoding, this.signalSums[index] / weight);
  }

  getMeanSignal(): number {
    if (this.encoding === "direction") {
      return Math.atan2(this.signalTotal, this.signalAuxTotal);
    }

    return this.signalSamples > 0 ? this.signalTotal / this.signalSamples : 0;
  }

  getLyapunovSpectrum(): LyapunovSpectrum | null {
    return this.lyapunov.getSpectrum();
  }

  getStats(rate: number, paused: boolean): SimulationStats {
    const coverage =
      this.density.length > 0 ? this.occupied / this.density.length : 0;
    const spectrum = this.lyapunov.getSpectrum();

    return {
      iterations: this.iterations,
      peak: this.peak,
      rate,
      paused,
      coverage,
      meanSignal: this.getMeanSignal(),
      lyapunov1: spectrum ? spectrum.lambda1 : null,
      lyapunov2: spectrum ? spectrum.lambda2 : null,
      kaplanYorkeDimension: spectrum ? spectrum.kaplanYorkeDimension : null,
      lyapunovSamples: spectrum ? spectrum.samples : 0,
    };
  }

  private calculateSignal(
    nextVelocityX: number,
    nextVelocityY: number,
  ): number | null {
    if (this.encoding === "speed") {
      return Math.sqrt(
        nextVelocityX * nextVelocityX + nextVelocityY * nextVelocityY,
      );
    }

    if (this.encoding === "curvature") {
      if (!this.hasVelocity) {
        return null;
      }
      return calculateCurvature(
        this.velocityX,
        this.velocityY,
        nextVelocityX,
        nextVelocityY,
      );
    }

    if (this.encoding === "direction") {
      return Math.atan2(nextVelocityY, nextVelocityX);
    }

    return null;
  }

  private accumulateSignal(index: number, signal: number): void {
    if (this.encoding === "density") {
      return;
    }

    if (this.encoding === "direction") {
      const sin = Math.sin(signal);
      const cos = Math.cos(signal);
      this.signalSums[index] += sin;
      this.signalAuxSums[index] += cos;
      this.signalTotal += sin;
      this.signalAuxTotal += cos;
    } else {
      this.signalSums[index] += signal;
      this.signalTotal += signal;
    }

    this.signalSamples += 1;
  }
}

export type TimerAdapter = {
  setTimeout: (callback: () => void, delayMs: number) => number;
  clearTimeout: (handle: number) => void;
};

export class SimulationLoop {
  private timerId: number | undefined;
  private active = false;
  private paused = false;

  constructor(
    private readonly onTick: () => void,
    private readonly timers: TimerAdapter,
  ) {}

  start(): void {
    this.active = true;
    this.schedule();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.cancelScheduled();
    } else {
      this.schedule();
    }
  }

  isPaused(): boolean {
    return this.paused;
  }

  isScheduled(): boolean {
    return this.timerId !== undefined;
  }

  private schedule(): void {
    if (!this.active || this.paused || this.timerId !== undefined) {
      return;
    }

    this.timerId = this.timers.setTimeout(() => {
      this.timerId = undefined;
      if (!this.active || this.paused) {
        return;
      }

      this.onTick();
      this.schedule();
    }, 0);
  }

  private cancelScheduled(): void {
    if (this.timerId !== undefined) {
      this.timers.clearTimeout(this.timerId);
      this.timerId = undefined;
    }
  }
}
