import { formatBytes } from "../../discord/embeds.js";
import { personaOf, slidesFor, type Slide } from "../slides.js";
import type { WrappedStats } from "../stats.js";
import {
  Canvas,
  HEIGHT,
  WIDTH,
  capHeight,
  fitScale,
  random,
  textWidth,
} from "./canvas.js";
import { encodeGif } from "./gif.js";
import {
  DIM,
  FRAMES,
  GOLD,
  INK,
  VOID,
  bunting,
  confetti,
  fireworks,
  partyMascot,
  shimmer,
  skyline,
  stars,
  type Burst,
} from "./party.js";

const MID = WIDTH / 2;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const FLOPPY_BYTES = 1_474_560;

type Draw = (c: Canvas, s: WrappedStats, t: number) => void;

const count = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) =>
  n === 1 ? one : many;

export function monthName(index: number): string {
  return MONTHS[index] ?? "";
}

/** "2026-10-14" as "14 Oct". */
export function shortDate(date: string): string {
  return `${Number(date.slice(8))} ${monthName(Number(date.slice(5, 7)) - 1).slice(0, 3)}`;
}

/** The card's one big figure: gold, outlined, as large as the space allows. */
function hero(
  c: Canvas,
  value: string,
  x: number,
  y: number,
  t: number,
  room: { width: number; max: number; align?: "left" | "center" },
): number {
  const scale = fitScale(value, room.width, room.max);
  c.text(value, x, y, {
    color: GOLD,
    scale,
    align: room.align ?? "center",
    outline: VOID,
    shadow: "#7a4a0c",
    paint: shimmer(t),
  });
  return capHeight(scale);
}

function line(
  c: Canvas,
  value: string,
  x: number,
  y: number,
  options: {
    scale?: number;
    color?: string;
    align?: "left" | "center" | "right";
    width?: number;
  } = {},
): void {
  const { scale = 2, color = INK, align = "center", width = 300 } = options;
  c.text(value, x, y, {
    color,
    align,
    scale: fitScale(value, width, scale),
    outline: VOID,
  });
}

/** Story-style progress along the top edge. */
function progress(c: Canvas, at: number, total: number): void {
  const gap = 3;
  const width = Math.floor((WIDTH - 12 - gap * (total - 1)) / total);
  const left = Math.floor((WIDTH - (width + gap) * total + gap) / 2);
  for (let i = 0; i < total; i++)
    c.rect(left + i * (width + gap), 3, width, 2, i <= at ? INK : "#5d5a94");
}

const drawIntro: Draw = (c, s, t) => {
  c.gradient([VOID, "#1b1447", "#4a1f6e", "#a83a6e", "#f08a5a"]);
  stars(c, t, 11, 60, 110);
  fireworks(c, t, [
    { x: 60, y: 40, radius: 34, at: 18, color: 0 },
    { x: 262, y: 44, radius: 40, at: 5, color: 2 },
    { x: 170, y: 32, radius: 26, at: 12, color: 1 },
  ]);
  skyline(c, t, 5, 58, ["#120d2e", "#1c1440"]);
  partyMascot(c, 218, 112, t);
  line(c, "Image Uploader", 18, 62, { align: "left" });
  hero(c, String(s.year), 18, 80, t, { width: 200, max: 8, align: "left" });
  c.text("Wrapped", 18, 130, {
    color: INK,
    scale: 5,
    outline: VOID,
    shadow: "#c2337c",
  });
};

const drawUploads: Draw = (c, s, t) => {
  c.gradient([VOID, "#241052", "#5b1f86", "#8c2f8f"]);
  stars(c, t, 21, 70, HEIGHT);
  fireworks(c, t, [
    { x: 40, y: 52, radius: 36, at: 0, color: 1 },
    { x: 282, y: 48, radius: 38, at: 9, color: 0 },
    { x: 48, y: 152, radius: 28, at: 14, color: 2 },
    { x: 276, y: 150, radius: 30, at: 19, color: 4 },
  ]);
  line(c, "This year you uploaded", MID, 34);
  const value = count(s.uploads);
  const scale = fitScale(value, 280, 11);
  hero(c, value, MID, 86 - Math.floor(capHeight(scale) / 2), t, {
    width: 280,
    max: 11,
  });
  line(c, plural(s.uploads, "file"), MID, 124, { scale: 3 });
  if (s.rank > 0 && s.uploaders > 1) {
    const text = `#${count(s.rank)} of ${count(s.uploaders)} uploaders`;
    const scale = fitScale(text, 290, 2);
    const width = textWidth(text, scale) + 16;
    c.panel(MID - width / 2, 156, width, 22, VOID);
    c.panel(MID - width / 2 + 1, 157, width - 2, 20, "#3a1a6a");
    c.text(text, MID, 167 - Math.floor(capHeight(scale) / 2), {
      color: INK,
      scale,
      align: "center",
    });
  }
};

/** Two flutes, the front one catching the light, with bubbles that loop. */
function champagne(c: Canvas, x: number, y: number, t: number, seed: number) {
  const next = random(seed);
  const half = (row: number) => 8 + Math.round(Math.sin((row / 74) * 2.2) * 6);
  for (let row = 0; row < 74; row++) {
    const w = row > 62 ? Math.max(1, Math.round((74 - row) * 1.1)) : half(row);
    c.rect(x - w - 1, y + row, w * 2 + 3, 1, "#cfe9f5");
    const wet = row > 14;
    c.rect(x - w, y + row, w * 2 + 1, 1, wet ? "#e8a820" : "#1c3f5e");
    if (wet) c.rect(x - w + 2, y + row, 2, 1, "#ffe27a");
    if (row === 15 || row === 16)
      c.rect(x - w, y + row, w * 2 + 1, 1, "#fffbe6");
  }
  for (let i = 0; i < 9; i++) {
    const lane = Math.floor((next() - 0.5) * 12);
    const start = next() * 46;
    const rise = (start + (t / FRAMES) * 46) % 46;
    c.rect(
      x + lane,
      y + 62 - rise,
      i % 3 === 0 ? 2 : 1,
      i % 3 === 0 ? 2 : 1,
      INK,
    );
  }
  c.rect(x - 1, y + 74, 3, 26, "#cfe9f5");
  c.rect(x - 11, y + 100, 23, 2, "#cfe9f5");
  c.rect(x - 8, y + 99, 17, 1, "#cfe9f5");
}

const drawData: Draw = (c, s, t) => {
  c.gradient([VOID, "#0d2347", "#14506e", "#1f8a86"]);
  stars(c, t, 31, 60, 140);
  fireworks(c, t, [
    { x: 286, y: 40, radius: 30, at: 3, color: 0 },
    { x: 132, y: 168, radius: 24, at: 15, color: 3 },
  ]);
  c.rect(0, 178, WIDTH, 22, "#0a1a33");
  c.rect(0, 178, WIDTH, 1, "#3fc1f3");
  champagne(c, 34, 82, t, 3);
  champagne(c, 70, 74, t, 8);
  line(c, "You filled up", 108, 44, { align: "left", width: 200 });
  const height = hero(c, formatBytes(s.bytes), 108, 64, t, {
    width: 200,
    max: 7,
    align: "left",
  });
  const disks = Math.round(s.bytes / FLOPPY_BYTES);
  const y = 64 + height + 16;
  if (disks >= 2) {
    line(c, "That would take", 108, y, { align: "left", width: 200 });
    line(c, count(disks), 108, y + 18, {
      align: "left",
      width: 200,
      scale: 4,
    });
    line(c, "floppy disks", 108, y + 46, { align: "left", width: 200 });
  } else {
    line(c, "Small files,", 108, y, { align: "left", width: 200 });
    line(c, "big toast", 108, y + 18, { align: "left", width: 200 });
  }
};

// Told apart under simulated colour blindness on this card's background.
const PHOTO = "#2f8fd0";
const VIDEO = "#d9861f";

const drawMedia: Draw = (c, s, t) => {
  c.gradient([VOID, "#1a1650", "#2f2a86"]);
  confetti(c, t, 41, 34);
  bunting(c, t);
  const known = s.images + s.videos;
  line(c, "Your mix this year", MID, 42);

  // One cracker, split where photos end and videos begin.
  const left = 40;
  const right = WIDTH - 40;
  const span = right - left;
  let split = Math.round((s.images / known) * span);
  if (s.images > 0 && s.videos > 0)
    split = Math.min(span - 6, Math.max(6, split));
  const top = 72;
  const paper = (x: number, w: number, hex: string, lit: string) => {
    if (w <= 0) return;
    c.rect(x, top, w, 28, hex);
    c.rect(x, top + 3, w, 2, lit);
  };
  paper(left, split - (s.videos > 0 ? 1 : 0), PHOTO, "#8fd0f5");
  paper(
    left + split + (s.images > 0 ? 1 : 0),
    span - split - (s.images > 0 ? 1 : 0),
    VIDEO,
    "#ffcf80",
  );
  for (const [x, way, hex] of [
    [left - 1, -1, s.images > 0 ? PHOTO : VIDEO],
    [right, 1, s.videos > 0 ? VIDEO : PHOTO],
  ] as const) {
    for (let i = 0; i < 20; i++) {
      const pinch = i < 5 ? 14 - i * 2 : 4 + (i - 5) * 0.8;
      const frill = i > 16 && (i + t) % 2 === 0 ? 2 : 0;
      c.rect(x + way * i, top + 14 - pinch + frill, 1, pinch * 2 - frill, hex);
    }
    c.rect(x + way * 5 - 1, top + 9, 3, 10, GOLD);
  }

  const column = (x: number, n: number, label: string, hex: string) => {
    c.rect(x - 18, 154, 36, 3, hex);
    hero(c, count(n), x, 124, t, { width: 120, max: 5 });
    line(c, plural(n, label), x, 164);
  };
  column(92, s.images, "photo", PHOTO);
  column(228, s.videos, "video", VIDEO);
};

/** Sequential, one hue: dark window to bright window. */
const LIGHTS = ["#231f52", "#7a4a0c", "#c98a12", "#f5c518", "#fff3b0"];

const drawDays: Draw = (c, s, t) => {
  c.gradient([VOID, "#14123c", "#231d5c"]);
  stars(c, t, 51, 40, HEIGHT);
  const pitch = 8;
  const jan = new Date(Date.UTC(s.year, 0, 1)).getUTCDay();
  const total =
    (Date.UTC(s.year + 1, 0, 1) - Date.UTC(s.year, 0, 1)) / 86_400_000;
  const julyFirst = (Date.UTC(s.year, 6, 1) - Date.UTC(s.year, 0, 1)) / 864e5;
  // Weeks run left to right, Sunday on top, in two half-year blocks.
  const blocks = [
    { from: 0, to: julyFirst, y: 38 },
    { from: julyFirst, to: total, y: 118 },
  ];
  const next = random(9);
  for (const block of blocks) {
    const first = Math.floor((block.from + jan) / 7);
    c.panel(8, block.y - 4, 27 * pitch + 7, 7 * pitch + 7, VOID);
    for (let day = block.from; day < block.to; day++) {
      const week = Math.floor((day + jan) / 7) - first;
      const x = 12 + week * pitch;
      const y = block.y + ((day + jan) % 7) * pitch;
      const date = new Date(Date.UTC(s.year, 0, 1 + day));
      if (date.getUTCDate() === 1 && week < 26)
        c.text(monthName(date.getUTCMonth()).slice(0, 3), x, block.y - 13, {
          color: DIM,
        });
      const phase = Math.floor(next() * FRAMES);
      let level = Number(s.days[day] ?? -1);
      if (level < 0) {
        c.rect(x + 3, y + 3, 1, 1, "#3a3570");
        continue;
      }
      if (level > 0 && level < 4 && (t + phase) % FRAMES < 3) level += 1;
      c.rect(x, y, 7, 7, LIGHTS[level]!);
    }
  }
  const side = 274;
  const stat = (value: number, y: number, first: string, second: string) => {
    hero(c, count(value), side, y, t, { width: 76, max: 6 });
    line(c, first, side, y + 38, { width: 80 });
    line(c, second, side, y + 52, { width: 80 });
  };
  stat(s.activeDays, 34, plural(s.activeDays, "day"), "active");
  stat(s.longestStreak, 118, "day", "streak");
};

const drawMonths: Draw = (c, s, t) => {
  c.gradient([VOID, "#2a1450", "#8a2f5e", "#e8743c", "#ffc46b"]);
  stars(c, t, 61, 40, 90);
  const max = Math.max(...s.months);
  const best = s.months.indexOf(max);
  const base = 182;
  const width = 20;
  const pitch = 25;
  const left = Math.floor((WIDTH - pitch * 12 + pitch - width) / 2);
  const top = (n: number) => base - Math.max(2, Math.round((n / max) * 84));
  const peakX = left + best * pitch + width / 2;
  const bursts: Burst[] = [
    { x: peakX, y: 78, radius: 34, at: 20, color: 0 },
    { x: best < 6 ? 270 : 50, y: 70, radius: 26, at: 8, color: 1 },
  ];
  fireworks(c, t, bursts);
  c.rect(0, base, WIDTH, HEIGHT - base, VOID);
  s.months.forEach((n, month) => {
    const x = left + month * pitch;
    const y = top(n);
    const lead = month === best;
    c.rect(x, y, width, base - y, lead ? "#f5c518" : "#2b1b52");
    if (base - y > 6) {
      const next = random(month + 70);
      for (let wy = y + 4; wy < base - 4; wy += 6)
        for (let wx = x + 3; wx < x + width - 3; wx += 5) {
          const lit = next() > 0.35;
          const phase = Math.floor(next() * FRAMES);
          const off = (t + phase) % FRAMES < 2;
          if (lit && !off) c.rect(wx, wy, 3, 3, lead ? "#8a4a10" : "#c98a12");
        }
    }
    c.text(monthName(month).slice(0, 1), x + width / 2, base + 5, {
      color: lead ? INK : DIM,
      scale: 2,
      align: "center",
    });
  });
  line(c, count(max), peakX, top(max) - 15);
  line(c, "Your biggest month was", MID, 16);
  hero(c, monthName(best), MID, 34, t, { width: 290, max: 5 });
};

const drawCommands: Draw = (c, s, t) => {
  c.gradient([VOID, "#0c1440", "#1c2a78"]);
  // Stars stream past instead of blinking: everything here is flying.
  const next = random(71);
  for (let i = 0; i < 70; i++) {
    const loops = 1 + (i % 2);
    const x =
      (((next() * WIDTH - (t / FRAMES) * WIDTH * loops) % WIDTH) + WIDTH) %
      WIDTH;
    c.rect(x, next() * HEIGHT, 1 + loops, 1, loops > 1 ? "#a9a6d6" : "#5d5a94");
  }
  line(c, "Your launch codes", MID, 16);
  const rows = s.topCommands;
  const max = rows[0]?.[1] ?? 1;
  const pitch = 30;
  const top = 42 + Math.floor(((5 - rows.length) * pitch) / 2);
  const labels = Math.max(...rows.map(([name]) => textWidth(`/${name}`, 2)));
  const from = Math.max(90, labels + 20);
  const widest = Math.max(...rows.map(([, n]) => textWidth(count(n), 2)));
  const room = WIDTH - from - widest - 30;
  rows.forEach(([name, n], i) => {
    const y = top + i * pitch;
    const end = from + Math.max(3, Math.round((n / max) * room));
    line(c, `/${name}`, from - 10, y + 3, {
      align: "right",
      width: labels,
    });
    // The trail is the bar; the rocket only marks where it ends.
    c.rect(from, y + 4, end - from, 8, "#2f8fd0");
    c.rect(from, y + 5, end - from, 2, "#8fd0f5");
    const flame = (t + i * 5) % 4 < 2 ? 5 : 3;
    c.rect(end - flame + 1, y + 6, flame, 4, "#f08a5a");
    c.rect(end - 1, y + 7, 2, 2, "#fff3b0");
    c.rect(end + 1, y + 3, 9, 10, INK);
    c.rect(end + 10, y + 5, 2, 6, "#ff6fae");
    c.rect(end + 12, y + 7, 2, 2, "#ff6fae");
    c.rect(end + 1, y + 1, 3, 2, "#ff6fae");
    c.rect(end + 1, y + 13, 3, 2, "#ff6fae");
    c.rect(end + 5, y + 6, 3, 3, "#1c2a78");
    line(c, count(n), end + 19, y + 3, { align: "left" });
  });
};

const drawPersona: Draw = (c, s, t) => {
  c.gradient([VOID, "#4a1060", "#a3246e", "#ff6f91"]);
  // Beams sweep from the disco ball, one beam's width per loop.
  const ballX = 262;
  const ballY = 44;
  const sector = Math.PI / 6;
  c.tint("#ffb3cf", 0.28, (x, y) => {
    const angle = Math.atan2(y - ballY, x - ballX) + Math.PI * 2;
    return (angle + (t / FRAMES) * sector * 2) % (sector * 2) < sector * 0.8;
  });
  confetti(c, t, 81, 16);
  c.rect(ballX, 8, 1, 16, INK);
  c.disc(ballX, ballY, 22, VOID);
  for (let y = -20; y <= 20; y++)
    for (let x = -20; x <= 20; x++) {
      if (x * x + y * y > 420) continue;
      const bend = Math.sqrt(Math.max(1, 441 - y * y));
      const u = Math.floor(
        (Math.asin(Math.max(-1, Math.min(1, x / bend))) * 8) / 1.6 + 20,
      );
      const v = Math.floor((y + 21) / 5);
      if ((y + 21) % 5 === 0) {
        c.dot(ballX + x, ballY + y, "#4d4a7c");
        continue;
      }
      const glint = (u * 7 + v * 5 + Math.floor(t / 2)) % 12;
      c.dot(
        ballX + x,
        ballY + y,
        glint === 0
          ? "#ffffff"
          : glint < 4
            ? "#dad9e7"
            : glint < 8
              ? "#a8aac0"
              : "#7d7aa8",
      );
    }
  partyMascot(c, 216, 108, t);
  const persona = personaOf(s);
  const words = persona.name.split(" ");
  line(c, "This year you were", 16, 34, { align: "left", width: 210 });
  let y = 58;
  words.forEach((word, i) => {
    // "The" is a lead-in; the rest carries the card.
    if (i === 0) {
      line(c, word, 16, y, { align: "left", scale: 3 });
      y += 26;
      return;
    }
    const width = y > 90 ? 196 : 212;
    y += hero(c, word, 16, y, t, { width, max: 6, align: "left" }) + 12;
  });
  line(c, persona.proof, 16, y + 6, { align: "left", width: 196 });
};

const drawFinale: Draw = (c, s, t) => {
  c.gradient([VOID, "#1b1447", "#3b1f78", "#7a2f8a"]);
  stars(c, t, 91, 60, 120);
  fireworks(c, t, [
    { x: 38, y: 50, radius: 34, at: 2, color: 0 },
    { x: 284, y: 46, radius: 36, at: 10, color: 1 },
    { x: 96, y: 34, radius: 24, at: 17, color: 2 },
    { x: 226, y: 34, radius: 24, at: 21, color: 3 },
  ]);
  confetti(c, t, 95, 26);
  line(c, "Happy new year", MID, 20, { scale: 3 });
  hero(c, String(s.year + 1), MID, 46, t, { width: 260, max: 9 });
  const tiles: [string, string][] = [
    ...((s.uploads > 0
      ? [
          [count(s.uploads), plural(s.uploads, "upload")],
          [formatBytes(s.bytes), "sent"],
        ]
      : [[count(s.commands), plural(s.commands, "command")]]) as [
      string,
      string,
    ][]),
    [count(s.activeDays), s.activeDays === 1 ? "day active" : "days active"],
    [count(s.longestStreak), "day streak"],
  ];
  tiles.forEach(([value, label], i) => {
    const alone = i % 2 === 0 && i === tiles.length - 1;
    const x = alone ? 87 : 12 + (i % 2) * 150;
    const y = 104 + Math.floor(i / 2) * 37;
    c.panel(x, y, 146, 34, VOID);
    c.panel(x + 1, y + 1, 144, 32, "#2c1c5e");
    c.text(value, x + 73, y + 6, {
      color: GOLD,
      scale: fitScale(value, 136, 2),
      align: "center",
    });
    c.text(label, x + 73, y + 20, {
      color: INK,
      scale: fitScale(label, 136, 2),
      align: "center",
    });
  });
  line(c, `My ${s.year} Wrapped · imageuploader.xyz`, MID, 184, { scale: 1 });
};

const DRAW: Record<Slide, Draw> = {
  intro: drawIntro,
  uploads: drawUploads,
  data: drawData,
  media: drawMedia,
  days: drawDays,
  months: drawMonths,
  commands: drawCommands,
  persona: drawPersona,
  finale: drawFinale,
};

export async function renderCard(
  slide: Slide,
  stats: WrappedStats,
): Promise<Buffer> {
  const canvas = new Canvas();
  const slides = slidesFor(stats);
  function* frames() {
    for (let t = 0; t < FRAMES; t++) {
      DRAW[slide](canvas, stats, t);
      progress(canvas, slides.indexOf(slide), slides.length);
      yield canvas.pixels;
    }
  }
  return encodeGif(frames(), {
    width: WIDTH,
    height: HEIGHT,
    scale: 3,
    palette: canvas.palette,
    delay: 9,
  });
}
