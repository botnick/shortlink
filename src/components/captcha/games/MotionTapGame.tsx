import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { MotionTapPayload, ScenePoint } from "@shared/captcha";
import { SCENE_H, SCENE_W, TAP_SLOP } from "@shared/captcha";
import { useGameSurface, distance } from "../scene";
import { tr } from "@/i18n";
import type { GameProps } from "./types";

const FPS = 14;
const KB_STEP = 4;
const DARK = [30, 41, 84];
const LIGHT = [142, 162, 222];

/** A texture slides one way; inside one circle it slides the other way. Tap that
 *  circle, once per scene. Keyboard: arrows move a crosshair, Enter taps. */
export function MotionTapGame({ game, rec, disabled, onAnswer }: GameProps) {
  const { w, h, count, scenes, frames } = game.payload as MotionTapPayload;
  const canvas = useRef<HTMLCanvasElement>(null);
  const down = useRef<ScenePoint | null>(null);
  const { toScene, surfaceProps } = useGameSurface(rec);
  const [taps, setTaps] = useState<ScenePoint[]>([]);
  const [cursor, setCursor] = useState<ScenePoint | null>(null);
  const scene = Math.min(taps.length, scenes - 1);

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const raw = atob(frames);
    const perFrame = Math.ceil((w * h) / 8);
    const images = Array.from({ length: count }, (_, f) => {
      const img = ctx.createImageData(w, h);
      for (let i = 0; i < w * h; i++) {
        const on = raw.charCodeAt((scene * count + f) * perFrame + (i >> 3)) & (1 << (i & 7));
        const c = on ? LIGHT : DARK;
        img.data.set([c[0], c[1], c[2], 255], i * 4);
      }
      return img;
    });
    // Forwards then backwards: no jump where the loop closes.
    const cycle = Math.max(1, count * 2 - 2);
    let raf = 0;
    let shown = -1;
    const draw = (t: number) => {
      const k = Math.floor((t / 1000) * FPS) % cycle;
      const f = k < count ? k : cycle - k;
      if (f !== shown) ctx.putImageData(images[(shown = f)], 0, 0);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [w, h, count, frames, scene]);

  const mark = (p: ScenePoint) => {
    if (taps.length >= scenes) return;
    const next = [...taps, p];
    setTaps(next);
    if (next.length === scenes) onAnswer({});
  };

  const onKeyDown = (e: KeyboardEvent<SVGSVGElement>) => {
    if (disabled) return;
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const at = cursor ?? { x: SCENE_W / 2, y: SCENE_H / 2 };
    if (step) {
      e.preventDefault();
      setCursor({
        x: Math.min(SCENE_W, Math.max(0, at.x + step[0] * KB_STEP)),
        y: Math.min(SCENE_H, Math.max(0, at.y + step[1] * KB_STEP)),
      });
      return;
    }
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    if (e.repeat || taps.length >= scenes) return;
    rec.key("mark", at, e.nativeEvent.isTrusted);
    setCursor(at);
    mark(at);
  };

  const last = taps[taps.length - 1];
  return (
    <div className="relative size-full">
      <canvas ref={canvas} width={w} height={h} aria-hidden className="absolute inset-0 size-full" />
      <svg
        {...surfaceProps}
        // A tap needs no drag, so a swipe that starts here still scrolls the page.
        className="absolute inset-0 size-full touch-manipulation select-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
        role="application"
        aria-label={tr("Tap the circle that moves the other way, {0} times. With a keyboard, use the arrow keys and press Enter.", { 0: scenes })}
        tabIndex={disabled ? -1 : 0}
        style={{ cursor: disabled ? "default" : "pointer", WebkitTapHighlightColor: "transparent" }}
        onPointerDown={(e) => {
          if (disabled) return;
          setCursor(null);
          down.current = toScene(e);
        }}
        onPointerUp={(e) => {
          const from = down.current;
          down.current = null;
          if (from && !disabled && distance(from, toScene(e)) <= TAP_SLOP) mark(from);
        }}
        onPointerCancel={() => (down.current = null)}
        onPointerLeave={() => (down.current = null)}
        onKeyDown={onKeyDown}
      >
        {last && (
          <circle
            key={taps.length}
            className="hc-pop"
            cx={last.x}
            cy={last.y}
            r={5}
            fill="none"
            stroke="#fff"
            strokeWidth={1.2}
            style={{ transformBox: "fill-box", transformOrigin: "center" }}
          />
        )}
        {cursor && (
          <g transform={`translate(${cursor.x} ${cursor.y})`} stroke="#fff" strokeWidth={0.9} fill="none">
            <circle r={4} />
            <path d="M-7 0h4M3 0h4M0 -7v4M0 3v4" />
          </g>
        )}
      </svg>
      <div className="pointer-events-none absolute right-2 bottom-2 flex gap-1 rounded-full bg-black/50 px-1.5 py-1" aria-hidden>
        {Array.from({ length: scenes }, (_, i) => (
          <span key={i} className={`size-1.5 rounded-full ${i < taps.length ? "bg-white" : "bg-white/35"}`} />
        ))}
      </div>
      <span className="sr-only" aria-live="polite">
        {tr("{0} of {1} done", { 0: taps.length, 1: scenes })}</span>
    </div>
  );
}
