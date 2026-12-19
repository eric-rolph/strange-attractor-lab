import type { AttractorParams } from "./attractor";
import type { FieldEncoding } from "./density";
import {
  DEFAULT_BATCH_SIZE,
  FieldSimulation,
  SimulationLoop,
} from "./field-simulation";

type InitMessage = {
  type: "init";
  canvas: OffscreenCanvas;
  width: number;
  height: number;
  params: AttractorParams;
};

type ResizeMessage = {
  type: "resize";
  width: number;
  height: number;
};

type ParamsMessage = {
  type: "params";
  params: AttractorParams;
  transition?: "reset" | "decay";
};

type PauseMessage = {
  type: "pause";
  paused: boolean;
};

type EncodingMessage = {
  type: "encoding";
  encoding: FieldEncoding;
};

type ControlMessage =
  | InitMessage
  | ResizeMessage
  | ParamsMessage
  | PauseMessage
  | EncodingMessage
  | { type: "reset" }
  | { type: "export" };

const scope: DedicatedWorkerGlobalScope = self as unknown as DedicatedWorkerGlobalScope;
const RENDER_INTERVAL_MS = 75;
const STATS_INTERVAL_MS = 350;

const simulation = new FieldSimulation();
let canvas: OffscreenCanvas | undefined;
let context: OffscreenCanvasRenderingContext2D | null = null;
let imageData: ImageData | undefined;
let initialized = false;
let lastRenderAt = 0;
let lastStatsAt = performance.now();
let stepsSinceStats = 0;

const loop = new SimulationLoop(
  () => {
    if (!initialized) {
      return;
    }

    simulation.accumulate(DEFAULT_BATCH_SIZE);
    stepsSinceStats += DEFAULT_BATCH_SIZE;
    const now = performance.now();
    if (now - lastRenderAt >= RENDER_INTERVAL_MS) {
      render(now);
    }
    postStats(now);
  },
  {
    setTimeout: (callback, delayMs) => scope.setTimeout(callback, delayMs),
    clearTimeout: (handle) => scope.clearTimeout(handle),
  },
);

function resetViewState(now = performance.now()): void {
  imageData = context?.createImageData(simulation.width, simulation.height);
  stepsSinceStats = 0;
  lastStatsAt = now;
  render(now);
  emitStats(0);
}

function resize(nextWidth: number, nextHeight: number): void {
  if (!canvas || !context) {
    return;
  }

  const width = Math.max(1, Math.floor(nextWidth));
  const height = Math.max(1, Math.floor(nextHeight));
  canvas.width = width;
  canvas.height = height;
  context.imageSmoothingEnabled = false;
  simulation.resize(width, height);
  resetViewState();
}

function render(now: number): void {
  if (!context || !imageData) {
    return;
  }

  simulation.renderToPixels(imageData.data);
  context.putImageData(imageData, 0, 0);
  lastRenderAt = now;
}

function emitStats(rate: number): void {
  scope.postMessage({
    type: "stats",
    ...simulation.getStats(rate, loop.isPaused()),
  });
}

function postStats(now: number): void {
  const elapsed = now - lastStatsAt;
  if (elapsed < STATS_INTERVAL_MS) {
    return;
  }

  const rate = Math.round((stepsSinceStats * 1000) / elapsed);
  emitStats(rate);
  lastStatsAt = now;
  stepsSinceStats = 0;
}

scope.addEventListener("message", (event: MessageEvent<ControlMessage>) => {
  const message = event.data;

  if (message.type === "init") {
    canvas = message.canvas;
    context = canvas.getContext("2d", { alpha: false });
    simulation.params = { ...message.params };
    initialized = true;
    resize(message.width, message.height);
    loop.start();
    return;
  }

  if (!initialized) {
    return;
  }

  if (message.type === "resize") {
    resize(message.width, message.height);
  } else if (message.type === "params") {
    const transition = message.transition ?? "reset";
    simulation.setParams(message.params, transition);
    if (transition === "reset") {
      resetViewState();
    } else if (loop.isPaused()) {
      render(performance.now());
      emitStats(0);
    }
  } else if (message.type === "pause") {
    loop.setPaused(message.paused);
    const now = performance.now();
    if (message.paused) {
      render(now);
    }
    stepsSinceStats = 0;
    lastStatsAt = now;
    emitStats(0);
  } else if (message.type === "encoding") {
    simulation.setEncoding(message.encoding);
    resetViewState();
  } else if (message.type === "reset") {
    simulation.reset();
    resetViewState();
  } else if (message.type === "export" && canvas) {
    void canvas.convertToBlob({ type: "image/png" }).then((blob) => {
      scope.postMessage({ type: "export", blob });
    });
  }
});
