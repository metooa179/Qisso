import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';

/**
 * Draws the Qisso mark: a lit diya on a warm dark field. Rendered from maths
 * rather than an asset so the icon can be regenerated at any size and stays in
 * the repository as one small, reviewable script.
 */

const SIZE = 1024;

const clamp01 = (value) => Math.min(1, Math.max(0, value));
const smoothstep = (edge0, edge1, value) => {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;
const mixColor = (a, b, t) => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

const BG_CENTER = [42, 28, 18];
const BG_EDGE = [12, 9, 7];
const BOWL_DARK = [122, 68, 26];
const BOWL_LIGHT = [214, 148, 66];
const FLAME_CORE = [255, 249, 219];
const FLAME_MID = [255, 203, 96];
const FLAME_EDGE = [255, 122, 34];
const GLOW = [255, 160, 60];

// Lamp geometry, in pixels of the 1024 grid.
const RIM_Y = 700;
const RIM_RX = 300;
const RIM_RY = 84;
const BOWL_RY = 158;
const FLAME_BASE_Y = 668;
const FLAME_TIP_Y = 268;
const FLAME_HALF_WIDTH = 88;
const FLAME_HEIGHT = FLAME_BASE_Y - FLAME_TIP_Y;
const FLAME_ROUNDING = 44;

/** Half-width of the flame at height `y`: a teardrop with a rounded base. */
function flameHalfWidth(y) {
  const t = (FLAME_BASE_Y - y) / FLAME_HEIGHT;
  if (t < 0 || t > 1) {
    const circleY = y - (FLAME_BASE_Y - FLAME_ROUNDING);
    const inside = FLAME_ROUNDING * FLAME_ROUNDING - circleY * circleY;
    return inside > 0 ? Math.sqrt(inside) : -1;
  }
  const body = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.78)), 0.72);
  const teardrop = FLAME_HALF_WIDTH * body * (1 - 0.34 * t);
  const circleY = y - (FLAME_BASE_Y - FLAME_ROUNDING);
  const inside = FLAME_ROUNDING * FLAME_ROUNDING - circleY * circleY;
  const circle = inside > 0 ? Math.sqrt(inside) : 0;
  return Math.max(teardrop, circle);
}

function background(x, y) {
  const dx = (x - SIZE / 2) / (SIZE * 0.72);
  const dy = (y - SIZE * 0.46) / (SIZE * 0.72);
  const distance = Math.min(1, Math.sqrt(dx * dx + dy * dy));
  return mixColor(BG_CENTER, BG_EDGE, smoothstep(0, 1, distance));
}

function over(base, color, alpha) {
  return [
    mix(base[0], color[0], alpha),
    mix(base[1], color[1], alpha),
    mix(base[2], color[2], alpha),
  ];
}

function shade(x, y) {
  let color = background(x, y);

  // Warm light pooling around the flame.
  const glowDistance = Math.hypot(x - SIZE / 2, y - (FLAME_BASE_Y - 190)) / (SIZE * 0.46);
  color = over(color, GLOW, 0.5 * (1 - smoothstep(0, 1, glowDistance)) ** 2);

  // Diya: a bowl below the rim, the dark inside of the bowl above it, and a
  // bright rim ring that ties the two together.
  const bodyDistance = Math.hypot((x - SIZE / 2) / RIM_RX, (y - RIM_Y) / BOWL_RY);
  const bodyMask = smoothstep(1.0, 0.988, bodyDistance) * smoothstep(RIM_Y - 2, RIM_Y + 4, y);
  if (bodyMask > 0) {
    const depth = clamp01((y - RIM_Y) / BOWL_RY);
    const bodyColor = mixColor(BOWL_LIGHT, BOWL_DARK, Math.pow(depth, 0.8));
    color = over(color, bodyColor, bodyMask);
  }

  const innerDistance = Math.hypot((x - SIZE / 2) / (RIM_RX - 10), (y - RIM_Y) / (RIM_RY - 8));
  const innerMask =
    smoothstep(1.0, 0.96, innerDistance) * smoothstep(RIM_Y - 1, RIM_Y - 8, y);
  if (innerMask > 0) {
    color = over(color, [58, 30, 12], innerMask * 0.92);
  }

  const rimDistance = Math.hypot((x - SIZE / 2) / RIM_RX, (y - RIM_Y) / RIM_RY);
  const rimMask = smoothstep(1.02, 0.985, rimDistance) * smoothstep(0.9, 0.97, rimDistance);
  if (rimMask > 0) {
    color = over(color, [236, 176, 92], rimMask);
  }

  // Flame, drawn as a teardrop with a soft edge.
  const halfWidth = flameHalfWidth(y);
  if (halfWidth > 0) {
    const t = clamp01((FLAME_BASE_Y - y) / FLAME_HEIGHT);
    const edge = smoothstep(halfWidth + 2, halfWidth - 2, Math.abs(x - SIZE / 2));
    if (edge > 0) {
      const core = 1 - clamp01(Math.abs(x - SIZE / 2) / Math.max(1, halfWidth));
      const height = mixColor(FLAME_MID, FLAME_EDGE, smoothstep(0.15, 0.95, t));
      const flameColor = mixColor(FLAME_CORE, height, smoothstep(0.05, 0.75, core));
      color = over(color, flameColor, edge);
    }
  }

  // Wick: a short dark line the flame sits on.
  const wickMask =
    smoothstep(7, 3, Math.abs(x - SIZE / 2)) *
    smoothstep(FLAME_BASE_Y - 26, FLAME_BASE_Y - 16, y) *
    (1 - smoothstep(RIM_Y - 4, RIM_Y + 6, y));
  if (wickMask > 0) color = over(color, [40, 24, 14], wickMask);

  return color;
}

const png = new PNG({ width: SIZE, height: SIZE });
for (let y = 0; y < SIZE; y += 1) {
  for (let x = 0; x < SIZE; x += 1) {
    const [r, g, b] = shade(x + 0.5, y + 0.5);
    const index = (SIZE * y + x) << 2;
    png.data[index] = Math.round(r);
    png.data[index + 1] = Math.round(g);
    png.data[index + 2] = Math.round(b);
    png.data[index + 3] = 255;
  }
}

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const targets = process.argv.slice(2);
const outputs = targets.length
  ? targets
  : [
      'apps/mobile/assets/icon.png',
      'apps/mobile/assets/adaptive-icon.png',
      'apps/mobile/assets/splash-icon.png',
      'apps/desktop/assets/icon.png',
      'apps/web/public/icon.png',
    ];

const buffer = PNG.sync.write(png);
for (const target of outputs) {
  const file = path.resolve(root, target);
  writeFileSync(file, buffer);
  process.stdout.write(`wrote ${path.relative(root, file)}\n`);
}
