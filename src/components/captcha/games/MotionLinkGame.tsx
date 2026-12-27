import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { MotionLinkPayload, ScenePoint } from "@shared/captcha";
import { SCENE_H, SCENE_W } from "@shared/captcha";
import { useGameSurface, distance } from "../scene";
import type { GameProps } from "./types";

const FPS = 12;
const KB_STEP = 4;
// Two close tones: motion reads clearly without a harsh black/white flicker.
const DARK = [38, 46, 72];
const LIGHT = [126, 140, 178];

/** TV static with two drifting patches; press on one and drag to the other, or
 *  move the crosshair with the arrow keys and press Enter on each patch. */
export function MotionLinkGame({ game, rec, disabled, onAnswer }: GameProps) {
  const { w, h, count, frames } = game.payload as MotionLinkPayload;
  const canvas = useRef<HTMLCanvasElement>(null);
  const { toScene, surfaceProps } = useGameSurface(rec);
  const [from, setFrom] = useState<ScenePoint | null>(null);
  const [to, setTo] = useState<ScenePoint | null>(null);
  const [cursor, setCursor] = useState<ScenePoint | null>(null);

  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!ctx) return;
    const raw = atob(frames);
    const perFrame = Math.ceil((w * h) / 8);
    const images = Array.from({ length: count }, (_, f) => {
      const img = ctx.createImageData(w, h);
      for (let i = 0; i < w * h; i++) {
        const on = raw.charCodeAt(f * perFrame + (i >> 3)) & (1 << (i & 7));
        const c = on ? LIGHT : DARK;
        img.data.set([c[0], c[1], c[2], 255], i * 4);
      }
      return img;
    });
    let raf = 0;
    let shown = -1;
    const draw = (t: number) => {
      const f = Math.floor((t / 1000) * FPS) % count;
      if (f !== shown) ctx.putImageData(images[(shown = f)], 0, 0);
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [w, h, count, frames]);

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
    if (e.repeat) return;
    rec.key("mark", at, e.nativeEvent.isTrusted);
    if (from) {
      setTo(at);
      onAnswer({});
    } else {
      setCursor(at);
      setFrom(at);
    }
  };

  const end = to ?? (from && cursor);
  return (
    <div className="relative size-full">
      <canvas
        ref={canvas}
        width={w}
        height={h}
        aria-hidden
        className="absolute inset-0 size-full"
        style={{ imageRendering: "pixelated" }}
      />
      <svg
        {...surfaceProps}
        className="absolute inset-0 size-full touch-none select-none outline-none"
        role="application"
        aria-label="Two patches drift in the static. Drag from one to the other, or use the arrow keys and press Enter on each."
        tabIndex={disabled ? -1 : 0}
        style={{ cursor: disabled ? "default" : "crosshair" }}
        onPointerDown={(e) => {
          if (disabled) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setCursor(null);
          setFrom(toScene(e));
          setTo(null);
        }}
        onPointerMove={(e) => {
          if (from && !cursor && !disabled) setTo(toScene(e));
        }}
        onPointerUp={(e) => {
          if (!from || cursor || disabled) return;
          // A tap is not a line: let them start again without losing a try.
          if (distance(from, toScene(e)) < 12) {
            rec.reset();
            setFrom(null);
            setTo(null);
          } else onAnswer({});
        }}
        onPointerCancel={() => {
          rec.reset();
          setFrom(null);
          setTo(null);
        }}
        onKeyDown={onKeyDown}
      >
        {from && end && (
          <line x1={from.x} y1={from.y} x2={end.x} y2={end.y} stroke="#fff" strokeWidth={1.4} strokeLinecap="round" />
        )}
        {[from, to].map(
          (p, i) =>
            p && <circle key={i} cx={p.x} cy={p.y} r={2.4} fill="#fff" stroke="#1b2138" strokeWidth={0.8} />,
        )}
        {cursor && (
          <g transform={`translate(${cursor.x} ${cursor.y})`} stroke="#fff" strokeWidth={0.9} fill="none">
            <circle r={4} />
            <path d="M-7 0h4M3 0h4M0 -7v4M0 3v4" />
          </g>
        )}
      </svg>
    </div>
  );
}
