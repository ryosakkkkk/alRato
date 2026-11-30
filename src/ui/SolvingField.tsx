import { useEffect, useRef } from 'react';
import './solution-video.css';

/*
 * While the cloud solves: a dark board painted in math characters that never stops moving, like the
 * live ASCII wallpapers. Every cell holds one glyph in one solid colour (cyan, violet, amber or
 * white); a slow field moves their brightness and colour, and two bright bands travel through them,
 * a sine wave and a parabola, so the curves of the solution seem to be forming in the letters.
 * Drawn on a canvas at about 30 frames a second, sharp on any screen, and only while it is visible.
 */

const GLYPHS = ['x', 'y', '²', '³', '√', 'π', '∫', 'Σ', 'θ', 'Δ', '∞', '=', '+', '−', '×', '÷', '(', ')', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
const CYAN = '#22d3ee';
const VIOLET = '#a78bfa';
const AMBER = '#fbbf24';
const WHITE = '#f4f4f5';
const BACKGROUND = '#07070c';
/** The colours of the quiet field, by weight: mostly white and cyan, some violet, a little amber. */
const PALETTE = [WHITE, WHITE, CYAN, CYAN, VIOLET, AMBER];

/** A repeatable random number in [0, 1) for a cell. */
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

export function SolvingField({ label, sublabel }: { label: string; sublabel?: string }) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const box = host.current;
    const el = canvas.current;
    const ctx = el?.getContext('2d');
    if (!box || !el || !ctx) return;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    let width = 0;
    let height = 0;
    let ratio = 1;
    let cell = 16;
    let cols = 0;
    let rows = 0;
    let seeds = new Float32Array(0);
    let glyphs = new Uint8Array(0);
    let tones = new Uint8Array(0);
    let time = 4.2;
    let frame = 0;
    let lastNow = 0;
    let lastDraw = 0;
    let visible = true;

    const draw = (t: number) => {
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.globalAlpha = 1;
      ctx.fillStyle = BACKGROUND;
      ctx.fillRect(0, 0, width, height);
      ctx.font = `${Math.round(cell * 0.74)}px KaTeX_Main, KaTeX_Math, 'Cambria Math', 'Times New Roman', serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const middle = rows * 0.5;
      const amplitude = rows * 0.27;
      const wave = (2 * Math.PI) / Math.max(8, cols * 0.66);
      // The parabola's vertex walks across the board, then starts again.
      const sweep = ((t / 11) % 1) * (cols + 24) - 12;
      const spread = Math.max(6, cols * 0.17);
      const floor = rows * 0.8;
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const i = r * cols + c;
          const seed = seeds[i];
          const sine = middle + amplitude * Math.sin(wave * c - t * 1.05) * (0.8 + 0.2 * Math.sin(t * 0.3));
          const d1 = Math.abs(r - sine);
          const band1 = d1 < 1.9 ? (1 - d1 / 1.9) ** 1.6 : 0;
          const u = (c - sweep) / spread;
          const parabola = floor - u * u * rows * 0.42;
          const d2 = Math.abs(r - parabola);
          const band2 = d2 < 1.5 && Math.abs(u) < 2.2 ? (1 - d2 / 1.5) ** 1.6 : 0;
          const drift = 0.5 + 0.5 * Math.sin(0.17 * c + 0.11 * r + t * 0.42 + seed * 6.283) * Math.cos(0.07 * c - 0.13 * r - t * 0.23);
          const brightness = Math.min(1, 0.035 + 0.13 * drift * drift + 0.95 * band1 + 0.8 * band2);
          if (brightness < 0.04) continue;
          // The colour of the quiet field drifts in slow regions; the bands have their own.
          let colour = PALETTE[tones[i]];
          const region = Math.sin(0.05 * c + t * 0.06) + Math.sin(0.08 * r - t * 0.05 + seed);
          if (region > 1.1) colour = CYAN;
          else if (region < -1.25) colour = VIOLET;
          if (band2 > 0.2) colour = band2 > 0.75 ? AMBER : VIOLET;
          if (band1 > 0.2) colour = band1 > 0.72 ? WHITE : CYAN;
          // Now and then a character changes, like a counter ticking.
          const tick = Math.floor(t * 0.9 + seed * 17);
          const glyph = hash(i * 3.1 + tick) > 0.93 ? (glyphs[i] + tick) % GLYPHS.length : glyphs[i];
          const x = c * cell + cell / 2;
          const y = r * cell + cell / 2;
          if (brightness > 0.55) {
            ctx.globalAlpha = (brightness - 0.5) * 0.22;
            ctx.fillStyle = colour;
            ctx.fillRect(x - cell / 2 + 1, y - cell / 2 + 1, cell - 2, cell - 2);
          }
          ctx.globalAlpha = brightness;
          ctx.fillStyle = colour;
          ctx.fillText(GLYPHS[glyph], x, y);
        }
      }
      ctx.globalAlpha = 1;
    };

    const resize = () => {
      const rect = box.getBoundingClientRect();
      width = Math.max(1, Math.round(rect.width));
      height = Math.max(1, Math.round(rect.height));
      ratio = Math.min(2, window.devicePixelRatio || 1);
      el.width = Math.round(width * ratio);
      el.height = Math.round(height * ratio);
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
      cell = width < 480 ? 14 : 16;
      cols = Math.ceil(width / cell);
      rows = Math.ceil(height / cell);
      const count = cols * rows;
      seeds = new Float32Array(count);
      glyphs = new Uint8Array(count);
      tones = new Uint8Array(count);
      for (let i = 0; i < count; i += 1) {
        seeds[i] = hash(i + 0.5);
        glyphs[i] = Math.floor(hash(i * 7.3 + 1.7) * GLYPHS.length);
        tones[i] = Math.floor(hash(i * 13.7 + 5.1) * PALETTE.length);
      }
      draw(time);
    };

    const loop = (now: number) => {
      frame = 0;
      if (!visible || document.hidden) return;
      const dt = lastNow ? Math.min(80, now - lastNow) : 16;
      lastNow = now;
      time += dt / 1000;
      // About 30 frames a second is enough for drifting light and saves the battery.
      if (now - lastDraw >= 32) {
        lastDraw = now;
        draw(time);
      }
      frame = requestAnimationFrame(loop);
    };
    const start = () => {
      if (still || frame || !visible || document.hidden) return;
      lastNow = 0;
      frame = requestAnimationFrame(loop);
    };
    const stop = () => {
      cancelAnimationFrame(frame);
      frame = 0;
    };

    resize();
    const sizes = new ResizeObserver(resize);
    sizes.observe(box);
    const views =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(([entry]) => {
            visible = entry?.isIntersecting ?? true;
            if (visible) start();
            else stop();
          });
    views?.observe(box);
    const onVisibility = () => (document.hidden ? stop() : start());
    document.addEventListener('visibilitychange', onVisibility);
    // The glyphs look right once KaTeX's font is in; until then the canvas uses a serif fallback.
    void document.fonts?.load(`${cell}px KaTeX_Main`).then(() => draw(time)).catch(() => undefined);
    start();
    return () => {
      stop();
      sizes.disconnect();
      views?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return (
    <div ref={host} className="sv-field">
      <canvas ref={canvas} aria-hidden="true" />
      <div className="sv-field-chip" role="status">
        <span className="sv-field-dot" aria-hidden="true" />
        <span className="sv-field-text">
          <strong>{label}</strong>
          {sublabel && <small>{sublabel}</small>}
        </span>
      </div>
    </div>
  );
}
