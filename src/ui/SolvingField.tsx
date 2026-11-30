import { useEffect, useRef } from 'react';
import { useI18n } from '../i18n';
import './solution-video.css';

/*
 * While the cloud solves: a dark board painted in math characters that never stops moving, like the
 * live ASCII wallpapers. The board itself is calm, a faint grid of dots with a few characters
 * twinkling; what moves is made of solid tiles, one character per tile, each in one solid colour:
 * a sine wave in cyan and a parabola in violet travel through it, and a large symbol built from
 * amber tiles (π, ∫, Σ, √...) drifts across, as if the solution were being drawn in letters. Drawn
 * on a canvas from a pre-rendered sheet of glyphs, so every frame is cheap; only while visible.
 */

const GLYPHS = ['x', 'y', '²', '³', '√', 'π', '∫', 'Σ', 'θ', 'Δ', '∞', '=', '+', '−', '×', '÷', '(', ')', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];
const BACKGROUND = '#07070c';
/** Each hue: the colour of its characters and the dark solid tile behind them. */
const HUES = [
  { glyph: '#22d3ee', tile: '#0c3640' },
  { glyph: '#a78bfa', tile: '#2b2452' },
  { glyph: '#fbbf24', tile: '#3a2a06' },
  { glyph: '#f4f4f5', tile: '#1f1f27' },
];
const CYAN = 0;
const VIOLET = 1;
const AMBER = 2;
const WHITE = 3;
/** The symbols the drifting figure takes, one per pass. */
const FIGURES = ['π', '∫', 'Σ', '√', 'θ', '∞'];
const FONT = "KaTeX_Main, KaTeX_Math, 'Cambria Math', 'Times New Roman', serif";

/** A repeatable random number in [0, 1) for a cell. */
const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** A symbol as tiles: which cells of a rows-tall grid its ink covers. */
function figureCells(symbol: string, rows: number): { w: number; h: number; on: Uint8Array } {
  const scale = 4;
  const size = rows * scale;
  const canvas = document.createElement('canvas');
  canvas.width = size * 3;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { w: 0, h: 0, on: new Uint8Array(0) };
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  // Sized by its ink, not its em box, so a short symbol like π fills the figure as a tall one does.
  ctx.font = `${size}px ${FONT}`;
  const probe = ctx.measureText(symbol);
  const inkH = probe.actualBoundingBoxAscent + probe.actualBoundingBoxDescent || size * 0.7;
  const fontSize = Math.min(size * 2.2, (size * size * 0.9) / inkH);
  ctx.font = `${fontSize.toFixed(1)}px ${FONT}`;
  const ink = ctx.measureText(symbol);
  const height = ink.actualBoundingBoxAscent + ink.actualBoundingBoxDescent;
  const inkW = ink.actualBoundingBoxLeft + ink.actualBoundingBoxRight || ink.width;
  ctx.fillText(symbol, scale + ink.actualBoundingBoxLeft, (size - height) / 2 + ink.actualBoundingBoxAscent);
  const width = Math.min(canvas.width, Math.ceil(inkW) + 2 * scale);
  const pixels = ctx.getImageData(0, 0, width, size).data;
  const w = Math.ceil(width / scale);
  const on = new Uint8Array(w * rows);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < w; c += 1) {
      let ink = 0;
      for (let y = 0; y < scale; y += 1) {
        for (let x = 0; x < scale; x += 1) {
          const px = c * scale + x;
          if (px < width) ink += pixels[((r * scale + y) * width + px) * 4 + 3];
        }
      }
      on[r * w + c] = ink / (scale * scale * 255) > 0.3 ? 1 : 0;
    }
  }
  return { w, h: rows, on };
}

export function SolvingField({ label, sublabel, seconds }: { label: string; sublabel?: string; seconds?: number }) {
  const { t } = useI18n();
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
    let strength = new Float32Array(0);
    let hues = new Uint8Array(0);
    let backdrop: HTMLCanvasElement | null = null;
    let atlas: HTMLCanvasElement | null = null;
    let figures: { w: number; h: number; on: Uint8Array }[] = [];
    let time = 2.6;
    let frame = 0;
    let lastNow = 0;
    let visible = true;

    /** The grid of dots, drawn once per size. */
    const makeBackdrop = () => {
      const sheet = document.createElement('canvas');
      sheet.width = Math.round(width * ratio);
      sheet.height = Math.round(height * ratio);
      const g = sheet.getContext('2d');
      if (!g) return null;
      g.setTransform(ratio, 0, 0, ratio, 0, 0);
      g.fillStyle = BACKGROUND;
      g.fillRect(0, 0, width, height);
      g.fillStyle = 'rgba(244,244,245,0.11)';
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) g.fillRect(c * cell + cell / 2 - 0.5, r * cell + cell / 2 - 0.5, 1, 1);
      }
      return sheet;
    };

    /** Every glyph in every hue, drawn once per size, so a frame only copies them. */
    const makeAtlas = () => {
      const sheet = document.createElement('canvas');
      const px = Math.round(cell * ratio);
      sheet.width = GLYPHS.length * px;
      sheet.height = HUES.length * px;
      const g = sheet.getContext('2d');
      if (!g) return null;
      g.font = `${Math.round(px * 0.74)}px ${FONT}`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      HUES.forEach((hue, h) => {
        g.fillStyle = hue.glyph;
        GLYPHS.forEach((glyph, k) => g.fillText(glyph, k * px + px / 2, h * px + px / 2 + px * 0.03));
      });
      return sheet;
    };

    const glyphAt = (i: number, t: number, lively: boolean) => {
      // Now and then a character changes, like a counter ticking.
      if (!lively) return glyphs[i];
      const tick = Math.floor(t * 0.9 + seeds[i] * 17);
      return hash(i * 3.1 + tick) > 0.9 ? (glyphs[i] + tick) % GLYPHS.length : glyphs[i];
    };

    const draw = (t: number) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      if (backdrop) ctx.drawImage(backdrop, 0, 0);
      else {
        ctx.fillStyle = BACKGROUND;
        ctx.fillRect(0, 0, el.width, el.height);
      }
      if (!atlas) return;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      strength.fill(0);
      const set = (c: number, r: number, s: number, hue: number) => {
        if (c < 0 || c >= cols || r < 0 || r >= rows) return;
        const i = r * cols + c;
        if (s > strength[i]) {
          strength[i] = s;
          hues[i] = hue;
        }
      };
      // A sine wave travels across the board.
      const middle = rows * 0.42;
      const amplitude = rows * 0.24;
      const wave = (2 * Math.PI) / Math.max(10, cols * 0.7);
      for (let c = 0; c < cols; c += 1) {
        const y = middle + amplitude * Math.sin(wave * c - t * 1.1) * (0.85 + 0.15 * Math.sin(t * 0.3));
        for (let r = Math.floor(y - 2); r <= Math.ceil(y + 2); r += 1) {
          const d = Math.abs(r - y);
          if (d < 1.5) set(c, r, (1 - d / 1.5) ** 1.3, CYAN);
        }
      }
      // A parabola sweeps through, its vertex walking from left to right.
      const sweep = ((t / 12) % 1) * (cols + 30) - 15;
      const spread = Math.max(5, cols * 0.15);
      const floor = rows * 0.72;
      for (let c = 0; c < cols; c += 1) {
        const u = (c - sweep) / spread;
        if (Math.abs(u) > 2.3) continue;
        const y = floor - u * u * rows * 0.34;
        for (let r = Math.floor(y - 2); r <= Math.ceil(y + 2); r += 1) {
          const d = Math.abs(r - y);
          if (d < 1.2) set(c, r, (1 - d / 1.2) ** 1.3 * (1 - Math.max(0, Math.abs(u) - 1.9) / 0.4), VIOLET);
        }
      }
      // A large symbol of amber tiles drifts from right to left, a new one each pass.
      if (figures.length > 0) {
        const pass = 15;
        const round = Math.floor(t / pass);
        const figure = figures[round % figures.length];
        const k = (t % pass) / pass;
        const fx = Math.round(cols + 2 - k * (cols + figure.w + 4));
        const fy = Math.round(rows * 0.5 - figure.h / 2 + Math.sin(t * 0.7) * rows * 0.06);
        for (let r = 0; r < figure.h; r += 1) {
          for (let c = 0; c < figure.w; c += 1) if (figure.on[r * figure.w + c]) set(fx + c, fy + r, 1, AMBER);
        }
      }
      const px = Math.round(cell * ratio);
      for (let r = 0; r < rows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const i = r * cols + c;
          const s = strength[i];
          const x = c * cell;
          const y = r * cell;
          let hue = hues[i];
          let alpha = 0;
          if (s > 0.55) {
            // A solid tile, its character in the bright colour.
            ctx.globalAlpha = 1;
            ctx.fillStyle = HUES[hue].tile;
            ctx.fillRect(x + 1, y + 1, cell - 2, cell - 2);
            alpha = 1;
          } else if (s > 0.12) {
            alpha = 0.22 + 0.7 * s;
          } else {
            // The quiet board: a few characters twinkle where the dots are.
            const seed = seeds[i];
            if (seed > 0.14) continue;
            const twinkle = 0.5 + 0.5 * Math.sin(t * (0.6 + seed * 3) + seed * 40);
            alpha = 0.05 + 0.13 * twinkle * twinkle;
            hue = seed < 0.03 ? CYAN : seed < 0.05 ? VIOLET : WHITE;
          }
          ctx.globalAlpha = alpha;
          const glyph = glyphAt(i, t, s > 0.12);
          ctx.drawImage(atlas, glyph * px, hue * px, px, px, x, y, cell, cell);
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
      strength = new Float32Array(count);
      hues = new Uint8Array(count);
      for (let i = 0; i < count; i += 1) {
        seeds[i] = hash(i + 0.5);
        glyphs[i] = Math.floor(hash(i * 7.3 + 1.7) * GLYPHS.length);
      }
      backdrop = makeBackdrop();
      atlas = makeAtlas();
      const tall = Math.max(7, Math.min(13, Math.round(rows * 0.55)));
      figures = FIGURES.map((symbol) => figureCells(symbol, tall)).filter((f) => f.w > 0);
      // A still board shows the symbol in the middle of its way.
      draw(still ? 7.5 : time);
    };

    const loop = (now: number) => {
      frame = 0;
      if (!visible || document.hidden) return;
      const dt = lastNow ? Math.min(80, now - lastNow) : 16;
      lastNow = now;
      time += dt / 1000;
      draw(time);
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
    // The glyphs look right once KaTeX's font is in; until then the sheet uses a serif fallback.
    void document.fonts
      ?.load(`${cell}px KaTeX_Main`)
      .then(() => resize())
      .catch(() => undefined);
    start();
    return () => {
      stop();
      sizes.disconnect();
      views?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // What a screen reader hears once: never the ticking seconds, so it is not interrupted every second.
  const spoken = seconds !== undefined ? [label.replace(/[\s.…:]+$/u, ''), sublabel].filter(Boolean).join('. ') : [t('solve.solvingSr'), sublabel].filter(Boolean).join(' ');

  return (
    <div className="sv-field-wrap">
      <div ref={host} className="sv-field">
        <canvas ref={canvas} aria-hidden="true" />
        <div className="sv-field-chip" aria-hidden="true">
          <span className="sv-field-dot" />
          <span className="sv-field-text">
            <strong>
              {label}
              {seconds !== undefined && <span className="sv-field-sec"> · {seconds} s</span>}
            </strong>
            {sublabel && <small>{sublabel}</small>}
          </span>
        </div>
        <p className="sr-only" role="status">
          {spoken}
        </p>
      </div>
    </div>
  );
}
