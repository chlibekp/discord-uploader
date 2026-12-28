import { GLYPHS, MASCOT_COLORS, MASCOT_ROWS } from "./sprites.js";

export const WIDTH = 320;
export const HEIGHT = 200;

/** 4x4 ordered dither thresholds, 0 to 15. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** Seeded, so a card's fireworks are the same every time it is drawn. */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface TextOptions {
  color: string;
  scale?: number;
  align?: "left" | "center" | "right";
  /** Drawn one step down-right. */
  shadow?: string;
  /** Drawn all the way round, for text on top of a busy scene. */
  outline?: string;
  /** Overrides `color` per pixel; coordinates are canvas pixels. */
  paint?: (x: number, y: number) => string;
}

/** A 320x200 screen of palette indices. Colours are registered as they are used. */
export class Canvas {
  readonly pixels = new Uint8Array(WIDTH * HEIGHT);
  /** Index 0 stays free: the GIF encoder uses it for "unchanged". */
  readonly palette: string[] = ["#000000"];
  private readonly indices = new Map<string, number>();

  index(hex: string): number {
    let at = this.indices.get(hex);
    if (at === undefined) {
      if (this.palette.length === 256) throw new Error("Card palette is full");
      at = this.palette.push(hex) - 1;
      this.indices.set(hex, at);
    }
    return at;
  }

  dot(x: number, y: number, hex: string): void {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= WIDTH || y >= HEIGHT) return;
    this.pixels[y * WIDTH + x] = this.index(hex);
  }

  rect(x: number, y: number, w: number, h: number, hex: string): void {
    const index = this.index(hex);
    const left = Math.max(0, Math.round(x));
    const right = Math.min(WIDTH, Math.round(x) + Math.round(w));
    const bottom = Math.min(HEIGHT, Math.round(y) + Math.round(h));
    if (right <= left) return;
    for (let row = Math.max(0, Math.round(y)); row < bottom; row++)
      this.pixels.fill(index, row * WIDTH + left, row * WIDTH + right);
  }

  /** A box with its corners cut on the pixel grid, like the web pages' panels. */
  panel(x: number, y: number, w: number, h: number, hex: string): void {
    this.rect(x + 1, y, w - 2, h, hex);
    this.rect(x, y + 1, w, h - 2, hex);
  }

  disc(cx: number, cy: number, r: number, hex: string): void {
    for (let y = -r; y <= r; y++) {
      const half = Math.floor(Math.sqrt(r * r + r * 0.8 - y * y));
      if (half >= 0) this.rect(cx - half, cy + y, half * 2 + 1, 1, hex);
    }
  }

  /** Vertical blend through `stops`, dithered so it needs no in-between colours. */
  gradient(stops: readonly string[], top = 0, bottom = HEIGHT): void {
    const indices = stops.map((hex) => this.index(hex));
    for (let y = top; y < bottom; y++) {
      const at = ((y - top) / (bottom - top)) * (stops.length - 1);
      const low = Math.floor(at);
      const mix = (at - low) * 16;
      for (let x = 0; x < WIDTH; x++) {
        const lit = mix > BAYER[(y % 4) * 4 + (x % 4)]!;
        this.pixels[y * WIDTH + x] =
          indices[Math.min(low + (lit ? 1 : 0), stops.length - 1)]!;
      }
    }
  }

  /** Paint `hex` over a region at `amount` (0 to 1) density. */
  tint(
    hex: string,
    amount: number,
    inside: (x: number, y: number) => boolean,
  ): void {
    const index = this.index(hex);
    for (let y = 0; y < HEIGHT; y++)
      for (let x = 0; x < WIDTH; x++)
        if (amount * 16 > BAYER[(y % 4) * 4 + (x % 4)]! && inside(x, y))
          this.pixels[y * WIDTH + x] = index;
  }

  text(value: string, x: number, y: number, options: TextOptions): void {
    const { color, scale = 1, align = "left", shadow, outline } = options;
    const width = textWidth(value, scale);
    if (align === "center") x -= Math.floor(width / 2);
    if (align === "right") x -= width;
    const glyphs = (dx: number, dy: number, hex: string, painted = false) => {
      let left = x + dx;
      for (const ch of value.toUpperCase()) {
        const [advance, ...rows] = glyph(ch);
        rows.forEach((bits, row) => {
          // Row 2 is the top of a capital, so `y` is where the letters start.
          const top = y + dy + (row - 2) * scale;
          for (let column = 0; bits >> column; column++) {
            if (!((bits >> column) & 1)) continue;
            const cell = left + column * scale;
            if (!painted) this.rect(cell, top, scale, scale, hex);
            else
              for (let v = 0; v < scale; v++)
                for (let u = 0; u < scale; u++)
                  this.dot(
                    cell + u,
                    top + v,
                    options.paint!(cell + u, top + v),
                  );
          }
        });
        left += advance! * scale;
      }
    };
    const step = Math.max(1, Math.floor(scale / 2));
    if (outline)
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
        [1, 1],
        [-1, 1],
        [1, -1],
        [-1, -1],
      ] as const)
        glyphs(dx, dy, outline);
    if (shadow) glyphs(step, step, shadow);
    glyphs(0, 0, color, options.paint !== undefined);
  }

  mascot(x: number, y: number): void {
    MASCOT_ROWS.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) {
        const digit = parseInt(row[i]!, 16);
        if (digit) this.dot(x + i, y + j, MASCOT_COLORS[digit - 1]!);
      }
    });
  }
}

function glyph(ch: string): readonly number[] {
  return GLYPHS[ch] ?? GLYPHS["?"]!;
}

/** Height of a capital letter at `scale`. */
export const capHeight = (scale: number) => 5 * scale;

/** Width of the inked text, without the last letter's trailing gap. */
export function textWidth(value: string, scale = 1): number {
  let width = 0;
  for (const ch of value.toUpperCase()) width += glyph(ch)[0]! * scale;
  return Math.max(0, width - scale);
}

/** The largest scale up to `max` at which `value` fits in `width`. */
export function fitScale(value: string, width: number, max: number): number {
  let scale = max;
  while (scale > 1 && textWidth(value, scale) > width) scale -= 1;
  return scale;
}
