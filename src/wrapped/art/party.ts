import { Canvas, HEIGHT, WIDTH, random } from "./canvas.js";

/** Frames in one loop. Everything that moves is back where it began after these. */
export const FRAMES = 24;

export const INK = "#fdf6e3";
export const DIM = "#b9b4d8";
export const VOID = "#0b0a1e";
export const GOLD = "#f5c518";
/** Dark to bright and back, swept across the big numbers. */
const SHIMMER = ["#c98a12", "#f5c518", "#ffe27a", "#fffbe6", "#ffe27a"];
/** Each burst fades from its first colour to its last. */
const BURSTS = [
  ["#fffbe6", "#f5c518", "#c9781a", "#6b3a1c"],
  ["#ffe6f4", "#ff6fae", "#c2337c", "#5c1c52"],
  ["#e6fbff", "#3fc1f3", "#2a78c8", "#1e3a78"],
  ["#f0ffe6", "#7be07a", "#2f9e68", "#1a5148"],
  ["#f1eaff", "#a58bff", "#6a4fd8", "#352a80"],
] as const;
const CONFETTI = ["#f5c518", "#ff6fae", "#3fc1f3", "#7be07a", "#a58bff"];

/** A gold highlight that travels along the text once per loop. */
export function shimmer(t: number): (x: number, y: number) => string {
  const period = 160;
  return (x, y) => {
    const at = (((x + y - (t / FRAMES) * period) % period) + period) % period;
    if (at < 8) return SHIMMER[2]!;
    if (at < 16) return SHIMMER[3]!;
    if (at < 24) return SHIMMER[4]!;
    return y % 2 === 0 && at < 40 ? SHIMMER[4]! : SHIMMER[1]!;
  };
}

export function stars(
  c: Canvas,
  t: number,
  seed: number,
  count: number,
  bottom: number,
): void {
  const next = random(seed);
  for (let i = 0; i < count; i++) {
    const x = Math.floor(next() * WIDTH);
    const y = Math.floor(next() * bottom);
    const phase = Math.floor(next() * FRAMES);
    const blink = (t + phase) % FRAMES;
    c.dot(x, y, blink < 4 ? "#ffffff" : blink < 12 ? "#a9a6d6" : "#5d5a94");
  }
}

export interface Burst {
  x: number;
  y: number;
  radius: number;
  /** Frame of the loop it goes off on. */
  at: number;
  color: number;
}

export function fireworks(c: Canvas, t: number, bursts: Burst[]): void {
  const life = 17;
  const climb = FRAMES - life;
  bursts.forEach((burst, n) => {
    const colors = BURSTS[burst.color % BURSTS.length]!;
    const age = (((t - burst.at) % FRAMES) + FRAMES) % FRAMES;
    if (age >= life) {
      // The rocket on its way up, for the burst that opens the next loop.
      const left = 1 - (age - life + 1) / climb;
      const y = burst.y + left * 60;
      c.rect(burst.x, y, 1, 2, colors[0]);
      c.rect(burst.x, y + 2, 1, 3, colors[2]);
      return;
    }
    const next = random(n * 97 + burst.x);
    const spokes = 14 + Math.floor(burst.radius / 5);
    for (let i = 0; i < spokes * 2; i++) {
      const inner = i % 2 === 1;
      const angle = (i / (spokes * 2)) * Math.PI * 2 + next() * 0.12;
      const reach = burst.radius * (inner ? 0.55 : 0.9 + next() * 0.15);
      for (let tail = 0; tail < 3; tail++) {
        const a = (age + 1 - tail) / life;
        if (a <= 0) continue;
        const spread = reach * (1 - (1 - a) ** 3);
        const fall = a * a * 9;
        const shade = Math.min(3, Math.floor(a * 2.6 + tail * 0.7));
        if (a > 0.8 && (i + age) % 2 === 0) continue;
        // Bright heads are two pixels wide and their tails one.
        const size = tail === 0 && a < 0.8 ? 2 : 1;
        c.rect(
          burst.x + Math.cos(angle) * spread,
          burst.y + Math.sin(angle) * spread + fall,
          size,
          size,
          colors[shade]!,
        );
      }
    }
    if (age < 2) c.disc(burst.x, burst.y, 2 - age, colors[0]);
  });
}

/** Falls half a screen per loop; each piece has a twin half a screen away. */
export function confetti(
  c: Canvas,
  t: number,
  seed: number,
  count: number,
): void {
  const next = random(seed);
  const half = HEIGHT / 2;
  for (let i = 0; i < count; i++) {
    const x = next() * WIDTH;
    const y = next() * half;
    const phase = next() * Math.PI * 2;
    const hex = CONFETTI[i % CONFETTI.length]!;
    const turn = Math.sin((t / FRAMES) * Math.PI * 4 + phase);
    const sway = Math.sin((t / FRAMES) * Math.PI * 2 + phase) * 3;
    for (const twin of [0, half]) {
      const top = ((y + twin + (t / FRAMES) * half) % HEIGHT) - 4;
      const flat = Math.abs(turn) < 0.4;
      c.rect(x + sway, top, flat ? 3 : 2, flat ? 1 : 3, hex);
    }
  }
}

/** A dark row of buildings with a few windows switching on and off. */
export function skyline(
  c: Canvas,
  t: number,
  seed: number,
  height: number,
  walls: readonly string[],
): void {
  const next = random(seed);
  let built = 0;
  for (let x = -4; x < WIDTH;) {
    const w = 14 + Math.floor(next() * 16);
    const h = Math.floor(height * (0.45 + next() * 0.55));
    const top = HEIGHT - h;
    const wall = walls[built++ % walls.length]!;
    c.rect(x, top, w, h, wall);
    if (next() > 0.6) c.rect(x + w / 2 - 1, top - 6, 1, 6, wall);
    for (let wy = top + 4; wy < HEIGHT - 2; wy += 5)
      for (let wx = x + 3; wx < x + w - 4; wx += 4) {
        const roll = next();
        const phase = Math.floor(next() * FRAMES);
        if (roll > 0.42) continue;
        const off = roll < 0.05 && (t + phase) % FRAMES < 10;
        if (!off) c.rect(wx, wy, 2, 2, roll < 0.12 ? "#ffe27a" : "#c98a12");
      }
    x += w;
  }
}

/** The mascot dressed for the night. `x`, `y` is the sprite's top-left corner. */
export function partyMascot(c: Canvas, x: number, y: number, t: number): void {
  const bob = Math.sin((t / FRAMES) * Math.PI * 4) > 0 ? 0 : 1;
  y += bob;
  c.mascot(x, y);
  // The hat sits to the right of the antenna, leaning outwards.
  const hat = 24;
  for (let row = 0; row < hat; row++) {
    const half = (row / hat) * 9.5;
    const cx = x + 57 - row * 0.22;
    const top = y - 1 + row;
    c.rect(cx - half - 1, top, half * 2 + 3, 1, VOID);
    for (let u = -Math.floor(half); u <= half; u++) {
      const stripe = (((row + u) % 8) + 8) % 8 < 4;
      c.dot(cx + u, top, stripe ? "#ff6fae" : "#f5c518");
    }
  }
  c.rect(x + 41, y + 22, 22, 3, VOID);
  c.rect(x + 42, y + 22, 20, 2, "#fdf6e3");
  const puff = t % 12 < 6 ? "#fffbe6" : "#3fc1f3";
  c.disc(x + 57, y - 3, 3, VOID);
  c.disc(x + 57, y - 3, 2, puff);
}

/** Pennants strung across the top edge. */
export function bunting(c: Canvas, t: number): void {
  for (let i = 0; i < 20; i++) {
    const x = i * 16 + 2;
    const sag = Math.round(Math.sin(((x % 107) / 107) * Math.PI) * 7);
    c.rect(x - 2, 9 + sag, 16, 1, DIM);
    const lean = Math.sin((t / FRAMES) * Math.PI * 2 + i) > 0.3 ? 1 : 0;
    for (let row = 0; row < 8; row++) {
      const half = Math.floor((8 - row) / 1.6);
      c.rect(
        x + 6 - half + (row > 4 ? lean : 0),
        10 + sag + row,
        half * 2 + 1,
        1,
        CONFETTI[i % CONFETTI.length]!,
      );
    }
  }
}
