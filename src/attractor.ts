export type Point = {
  x: number;
  y: number;
};

export type AttractorParams = {
  a: number;
  b: number;
  c: number;
  d: number;
};

export type Jacobian2x2 = {
  j00: number;
  j01: number;
  j10: number;
  j11: number;
};

export type LyapunovSpectrum = {
  lambda1: number;
  lambda2: number;
  kaplanYorkeDimension: number;
  samples: number;
};

export const DEFAULT_PARAMS: AttractorParams = {
  a: 1.51,
  b: -1.54,
  c: 1.36,
  d: -1.75,
};

const MIN_TANGENT_NORM = 1e-15;
const LOG_MIN_NORM = Math.log(MIN_TANGENT_NORM);

export function stepAttractor(
  point: Point,
  params: AttractorParams,
): Point {
  return {
    x: Math.sin(params.a * point.y) - Math.cos(params.b * point.x),
    y: Math.sin(params.c * point.x) - Math.cos(params.d * point.y),
  };
}

export function iteratePoint(
  point: Point,
  params: AttractorParams,
): Point {
  return stepAttractor(point, params);
}

export function jacobianAttractor(
  point: Point,
  params: AttractorParams,
): Jacobian2x2 {
  return {
    j00: params.b * Math.sin(params.b * point.x),
    j01: params.a * Math.cos(params.a * point.y),
    j10: params.c * Math.cos(params.c * point.x),
    j11: params.d * Math.sin(params.d * point.y),
  };
}

export function kaplanYorkeDimension(
  lambda1: number,
  lambda2: number,
): number {
  if (!Number.isFinite(lambda1) || !Number.isFinite(lambda2)) {
    return 0;
  }

  const l1 = Math.max(lambda1, lambda2);
  const l2 = Math.min(lambda1, lambda2);

  if (l1 < 0) {
    return 0;
  }

  if (l1 + l2 >= 0) {
    return 2;
  }

  return Math.min(2, 1 + l1 / Math.abs(l2));
}

export class LyapunovTracker {
  private q1x = 1;
  private q1y = 0;
  private q2x = 0;
  private q2y = 1;
  private sum1 = 0;
  private sum2 = 0;
  samples = 0;

  reset(keepBasis = false): void {
    this.sum1 = 0;
    this.sum2 = 0;
    this.samples = 0;
    if (!keepBasis) {
      this.resetBasis();
    }
  }

  resetBasis(): void {
    this.q1x = 1;
    this.q1y = 0;
    this.q2x = 0;
    this.q2y = 1;
  }

  step(
    x: number,
    y: number,
    params: AttractorParams,
    accumulate = true,
  ): void {
    const j00 = params.b * Math.sin(params.b * x);
    const j01 = params.a * Math.cos(params.a * y);
    const j10 = params.c * Math.cos(params.c * x);
    const j11 = params.d * Math.sin(params.d * y);

    const v1x = j00 * this.q1x + j01 * this.q1y;
    const v1y = j10 * this.q1x + j11 * this.q1y;
    let v2x = j00 * this.q2x + j01 * this.q2y;
    let v2y = j10 * this.q2x + j11 * this.q2y;

    const r1 = Math.sqrt(v1x * v1x + v1y * v1y);
    let logR1 = LOG_MIN_NORM;
    if (r1 > MIN_TANGENT_NORM && Number.isFinite(r1)) {
      const inv1 = 1 / r1;
      this.q1x = v1x * inv1;
      this.q1y = v1y * inv1;
      logR1 = Math.log(r1);
    } else {
      this.q1x = 1;
      this.q1y = 0;
    }

    const proj = this.q1x * v2x + this.q1y * v2y;
    v2x -= proj * this.q1x;
    v2y -= proj * this.q1y;

    const r2 = Math.sqrt(v2x * v2x + v2y * v2y);
    let logR2 = LOG_MIN_NORM;
    if (r2 > MIN_TANGENT_NORM && Number.isFinite(r2)) {
      const inv2 = 1 / r2;
      this.q2x = v2x * inv2;
      this.q2y = v2y * inv2;
      logR2 = Math.log(r2);
    } else {
      this.q2x = -this.q1y;
      this.q2y = this.q1x;
    }

    if (accumulate) {
      this.sum1 += logR1;
      this.sum2 += logR2;
      this.samples += 1;
    }
  }

  getSpectrum(): LyapunovSpectrum | null {
    if (this.samples <= 0) {
      return null;
    }

    const raw1 = this.sum1 / this.samples;
    const raw2 = this.sum2 / this.samples;
    const lambda1 = Math.max(raw1, raw2);
    const lambda2 = Math.min(raw1, raw2);

    return {
      lambda1,
      lambda2,
      kaplanYorkeDimension: kaplanYorkeDimension(lambda1, lambda2),
      samples: this.samples,
    };
  }
}

export function estimateLyapunovSpectrum(
  params: AttractorParams,
  options: {
    burnIn?: number;
    steps?: number;
    initial?: Point;
  } = {},
): LyapunovSpectrum {
  const burnIn = Math.max(0, Math.floor(options.burnIn ?? 200));
  const steps = Math.max(1, Math.floor(options.steps ?? 20_000));
  let x = options.initial?.x ?? 0;
  let y = options.initial?.y ?? 0;
  const tracker = new LyapunovTracker();

  for (let index = 0; index < burnIn; index += 1) {
    const nextX = Math.sin(params.a * y) - Math.cos(params.b * x);
    const nextY = Math.sin(params.c * x) - Math.cos(params.d * y);
    if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) {
      x = 0;
      y = 0;
      tracker.resetBasis();
      continue;
    }
    tracker.step(x, y, params, false);
    x = nextX;
    y = nextY;
  }

  for (let index = 0; index < steps; index += 1) {
    const nextX = Math.sin(params.a * y) - Math.cos(params.b * x);
    const nextY = Math.sin(params.c * x) - Math.cos(params.d * y);
    if (!Number.isFinite(nextX) || !Number.isFinite(nextY)) {
      x = 0;
      y = 0;
      tracker.resetBasis();
      continue;
    }
    tracker.step(x, y, params, true);
    x = nextX;
    y = nextY;
  }

  return (
    tracker.getSpectrum() ?? {
      lambda1: 0,
      lambda2: 0,
      kaplanYorkeDimension: 0,
      samples: 0,
    }
  );
}

