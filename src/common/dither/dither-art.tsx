"use client";

import { useEffect, useRef, type CSSProperties } from "react";

import { DITHER_CELL_PX, DITHER_FIELDS, ditherPixels, type DitherTone, type DitherVariant } from "./dither-field";

/** Redraw rate for every moving dither on the page. */
const FPS = 12;
const FRAME_MS = 1000 / FPS;

/** One mounted canvas, as the shared ticker sees it. */
type Instance = {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  variant: DitherVariant;
  tone: DitherTone;
  image: ImageData | null;
  visible: boolean;
};

const instances = new Set<Instance>();
let frameId: number | null = null;
let lastFrameAt = 0;

const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const nowSeconds = () => performance.now() / 1000;

function draw(instance: Instance, t: number) {
  const { image, context, variant, tone } = instance;
  if (!image) return;
  ditherPixels(image.data, image.width, image.height, DITHER_FIELDS[variant], tone, t);
  context.putImageData(image, 0, 0);
}

/** Sizes the canvas to one pixel per dither cell (devicePixelRatio ignored on purpose) and draws a frame at once. */
function resize(instance: Instance, cssWidth: number, cssHeight: number) {
  const cell = DITHER_CELL_PX[instance.variant];
  const width = Math.round(cssWidth / cell);
  const height = Math.round(cssHeight / cell);
  if (width < 1 || height < 1) {
    instance.image = null;
    return;
  }
  if (instance.image?.width === width && instance.image.height === height) return;
  instance.canvas.width = width;
  instance.canvas.height = height;
  instance.image = instance.context.createImageData(width, height);
  draw(instance, prefersReducedMotion() ? 0 : nowSeconds());
}

/** One requestAnimationFrame loop for all instances, throttled to FPS; off-screen ones are skipped. */
function tick(now: number) {
  frameId = window.requestAnimationFrame(tick);
  if (now - lastFrameAt < FRAME_MS) return;
  lastFrameAt = now;
  const t = now / 1000;
  for (const instance of instances) if (instance.visible) draw(instance, t);
}

function startTicker() {
  if (frameId !== null || instances.size === 0 || document.hidden || prefersReducedMotion()) return;
  frameId = window.requestAnimationFrame(tick);
}

function stopTicker() {
  if (frameId === null) return;
  window.cancelAnimationFrame(frameId);
  frameId = null;
}

function onVisibilityChange() {
  if (document.hidden) stopTicker();
  else startTicker();
}

function register(instance: Instance) {
  if (instances.size === 0) document.addEventListener("visibilitychange", onVisibilityChange);
  instances.add(instance);
  startTicker();
}

function unregister(instance: Instance) {
  instances.delete(instance);
  if (instances.size > 0) return;
  stopTicker();
  document.removeEventListener("visibilitychange", onVisibilityChange);
}

/**
 * Moving ordered-dither art on a canvas: a lit orb, a faceted diamond, a ring, a drifting strip or a sparse backdrop,
 * in the warm, teal or ink tone. Size it with className/style (both width and height: a canvas does not stretch with
 * inset alone). Under prefers-reduced-motion it draws one frame and stays still.
 */
export function DitherArt({ variant, tone, className, style }: { variant: DitherVariant; tone: DitherTone; className?: string; style?: CSSProperties }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const instance: Instance = { canvas, context, variant, tone, image: null, visible: true };

    const sizer = new ResizeObserver(([entry]) => resize(instance, entry.contentRect.width, entry.contentRect.height));
    const watcher = new IntersectionObserver(([entry]) => {
      instance.visible = entry.isIntersecting;
    });
    sizer.observe(canvas);
    watcher.observe(canvas);
    register(instance);
    return () => {
      sizer.disconnect();
      watcher.disconnect();
      unregister(instance);
    };
  }, [variant, tone]);

  return <canvas ref={canvasRef} aria-hidden className={className} style={{ imageRendering: "pixelated", pointerEvents: "none", ...style }} />;
}
