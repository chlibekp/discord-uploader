// Turns the Silkscreen font and the mascot into the bitmap data the Wrapped
// cards are drawn from (src/wrapped/art/sprites.ts). The cards are rendered by a
// plain framebuffer at runtime, so neither a font engine nor a PNG decoder has
// to ship in the image. Re-run after replacing either asset:
//   node scripts/build-wrapped-sprites.mjs && pnpm dlx prettier --write src/wrapped/art/sprites.ts
import { chromium } from "@playwright/test";
import { readFile, writeFile } from "node:fs/promises";

const CHARS =
  " !\"#$%&'()*+,-./0123456789:;<=>?ABCDEFGHIJKLMNOPQRSTUVWXYZ[]_·×";
/** The mascot art is drawn on a grid of roughly 5.7px blocks. */
const GRID = 90;
const COLORS = 15;

const b64 = async (file) => (await readFile(file)).toString("base64");
const font = await b64("public/brand/silkscreen-400.woff2");
const mascot = await b64("public/brand/mascot.png");

const browser = await chromium.launch();
const page = await browser.newPage();

const glyphs = await page.evaluate(
  async ({ font, chars }) => {
    const face = new FontFace("S", `url(data:font/woff2;base64,${font})`);
    await face.load();
    document.fonts.add(face);
    const c = document.createElement("canvas");
    c.width = 16;
    c.height = 10;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.font = "8px S";
    const out = {};
    for (const ch of chars) {
      x.clearRect(0, 0, 16, 10);
      x.fillText(ch, 0, 7);
      const d = x.getImageData(0, 0, 16, 10).data;
      const rows = [];
      for (let j = 0; j < 10; j++) {
        let bits = 0;
        for (let i = 0; i < 16; i++)
          if (d[(j * 16 + i) * 4 + 3] > 127) bits |= 1 << i;
        rows.push(bits);
      }
      out[ch] = [Math.round(x.measureText(ch).width), ...rows];
    }
    return out;
  },
  { font, chars: CHARS },
);

const sprite = await page.evaluate(
  async ({ mascot, GRID, COLORS }) => {
    const img = new Image();
    img.src = `data:image/png;base64,${mascot}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = c.height = 512;
    const x = c.getContext("2d");
    x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, 512, 512).data;

    // One colour per block: the median of the block's centre, per channel.
    const step = 512 / GRID;
    const cells = [];
    for (let j = 0; j < GRID; j++)
      for (let i = 0; i < GRID; i++) {
        const ch = [[], [], []];
        for (let v = -1; v <= 1; v++)
          for (let u = -1; u <= 1; u++) {
            const px = Math.floor((i + 0.5) * step) + u;
            const py = Math.floor((j + 0.5) * step) + v;
            for (let k = 0; k < 3; k++) ch[k].push(d[(py * 512 + px) * 4 + k]);
          }
        cells.push(ch.map((a) => a.sort((p, q) => p - q)[4]));
      }

    // Cut the robot out of its round backdrop: everything outside the disc
    // goes, then the indigo sky and clouds are flooded away from the disc edge.
    const clear = new Uint8Array(GRID * GRID);
    const mid = (GRID - 1) / 2;
    const radius = (242 / 512) * GRID;
    const queue = [];
    for (let j = 0; j < GRID; j++)
      for (let i = 0; i < GRID; i++)
        if (Math.hypot(i - mid, j - mid) > radius - 1) {
          clear[j * GRID + i] = 1;
          queue.push([i, j]);
        }
    const isSky = ([r, g, b]) =>
      b > 120 && b - r > 60 && b - g > 60 && Math.abs(r - g) < 40;
    // The box he carries is the same indigo as the sky and its outline has a
    // gap at the right hand, so the flood is fenced out of it (source pixels).
    const inBox = (i, j) => {
      const px = (i + 0.5) * step;
      const py = (j + 0.5) * step;
      return px > 245 && py > 355 && py < 474 && px < 447 - (py - 355) * 0.33;
    };
    while (queue.length) {
      const [i, j] = queue.pop();
      for (const [u, v] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const n = i + u;
        const m = j + v;
        if (n < 0 || m < 0 || n >= GRID || m >= GRID) continue;
        const at = m * GRID + n;
        if (clear[at] || !isSky(cells[at]) || inBox(n, m)) continue;
        clear[at] = 1;
        queue.push([n, m]);
      }
    }

    // Specks of the disc's rim that the flood left standing on their own.
    for (let at = 0; at < clear.length; at++) {
      const around = [
        1,
        -1,
        GRID,
        -GRID,
        GRID + 1,
        GRID - 1,
        1 - GRID,
        -1 - GRID,
      ];
      if (around.every((o) => clear[at + o] !== 0)) clear[at] = 1;
    }

    // k-means from evenly spaced luminance seeds, so the result is stable.
    const solid = cells.filter((_, i) => !clear[i]);
    const lum = ([r, g, b]) => r * 0.3 + g * 0.59 + b * 0.11;
    const byLum = [...solid].sort((a, b) => lum(a) - lum(b));
    let centers = Array.from(
      { length: COLORS },
      (_, i) => byLum[Math.floor(((i + 0.5) / COLORS) * byLum.length)],
    );
    // The accents cover few pixels and would be averaged away otherwise.
    centers.splice(
      1,
      4,
      [245, 180, 50],
      [70, 200, 245],
      [40, 130, 120],
      [91, 84, 214],
    );
    const nearest = (p) => {
      let best = 0;
      let dist = Infinity;
      centers.forEach((q, i) => {
        const e = q.reduce((s, v, k) => s + (v - p[k]) ** 2, 0);
        if (e < dist) [best, dist] = [i, e];
      });
      return best;
    };
    for (let it = 0; it < 20; it++) {
      const sum = centers.map(() => [0, 0, 0, 0]);
      for (const p of solid) {
        const s = sum[nearest(p)];
        for (let k = 0; k < 3; k++) s[k] += p[k];
        s[3]++;
      }
      centers = centers.map((q, i) =>
        sum[i][3] ? [0, 1, 2].map((k) => Math.round(sum[i][k] / sum[i][3])) : q,
      );
    }
    // One hex digit per block; 0 is transparent.
    const rows = [];
    for (let j = 0; j < GRID; j++) {
      let row = "";
      for (let i = 0; i < GRID; i++) {
        const at = j * GRID + i;
        row += clear[at] ? "0" : (nearest(cells[at]) + 1).toString(16);
      }
      rows.push(row);
    }
    const hex = (p) =>
      "#" + p.map((v) => v.toString(16).padStart(2, "0")).join("");
    return { palette: centers.map(hex), rows };
  },
  { mascot, GRID, COLORS },
);
await browser.close();

await writeFile(
  "src/wrapped/art/sprites.ts",
  `// Generated by scripts/build-wrapped-sprites.mjs. Do not edit by hand.

/** Silkscreen at 8px: [advance, ...10 rows], bit 0 leftmost, baseline after row 6. */
export const GLYPHS: Record<string, readonly number[]> = ${JSON.stringify(glyphs)};

/** Mascot colours; a hex digit n in MASCOT_ROWS means MASCOT_COLORS[n - 1]. */
export const MASCOT_COLORS: readonly string[] = ${JSON.stringify(sprite.palette)};

/** One hex digit per pixel, 0 transparent. */
export const MASCOT_ROWS: readonly string[] = ${JSON.stringify(sprite.rows)};
`,
);
console.log(`Wrote ${CHARS.length} glyphs and a ${GRID}x${GRID} mascot`);
