import { afterEach, describe, expect, it } from "vitest";
import {
  interactionRequest,
  makeHarness,
  uploadCommand,
  type Harness,
} from "./helpers.js";
import { COMMANDS } from "../src/discord/register.js";
import { saveRecord } from "../src/storage/store.js";
import {
  DAY_TTL_SECONDS,
  USER_DAY_KEY,
  YEAR_UPLOADS_KEY,
  markUsageSince,
  recordCommandUse,
  recordUpload,
} from "../src/storage/usage.js";
import { renderCard } from "../src/wrapped/art/cards.js";
import { encodeGif } from "../src/wrapped/art/gif.js";
import { currentSeason, nextSeason } from "../src/wrapped/season.js";
import { SLIDES, personaOf, slidesFor } from "../src/wrapped/slides.js";
import {
  collectWrapped,
  seedWrapped,
  type WrappedStats,
} from "../src/wrapped/stats.js";

let h: Harness;
afterEach(() => h?.cleanup());

const NOW = Date.UTC(2026, 11, 28, 12);
const ALERT = "Your 2026 Wrapped is here!";

async function harness(now = NOW) {
  h = await makeHarness();
  h.deps.now = () => now;
  return h;
}

async function send(payload: Record<string, unknown>): Promise<any> {
  const res = await h.app.fetch(interactionRequest(uploadCommand(payload)));
  expect(res.status).toBe(200);
  return res.json();
}
const run = (name: string, id = "u1") =>
  send({
    data: { name, type: 1 },
    member: { user: { id, username: "pat", avatar: "abc" } },
  });
const press = (custom_id: string, id = "u1") =>
  send({ type: 3, data: { custom_id }, member: { user: { id } } });

/** Command usage in the harness is stamped with the real clock, so seed 2026. */
async function seedYear(id = "u1") {
  const { redis } = h.deps;
  // Saturday 10 October 2026, then the two days after it.
  const sat = Date.UTC(2026, 9, 10, 12);
  await recordUpload(redis, id, 1000, sat, "image");
  await recordUpload(redis, id, 3000, sat, "video");
  await recordUpload(redis, id, 500, sat + 86_400_000, "image");
  await recordCommandUse(redis, "gallery", id, sat + 2 * 86_400_000);
  await recordUpload(redis, id, 500, Date.UTC(2026, 10, 20), "image");
}

describe("season", () => {
  it("runs from 20 December through 5 January, every year", () => {
    for (const year of [2026, 2027, 2028, 2040]) {
      const open = Date.UTC(year, 11, 20);
      const close = Date.UTC(year + 1, 0, 6);
      expect(currentSeason(open - 1)).toBeNull();
      expect(currentSeason(open)?.year).toBe(year);
      expect(currentSeason(Date.UTC(year + 1, 0, 1))?.year).toBe(year);
      expect(currentSeason(close - 1)?.year).toBe(year);
      expect(currentSeason(close)).toBeNull();
    }
  });

  it("points at the next opening", () => {
    expect(nextSeason(Date.UTC(2027, 0, 6)).year).toBe(2027);
    expect(nextSeason(Date.UTC(2026, 11, 19)).year).toBe(2026);
  });

  it("keeps day buckets until the last day of the season", () => {
    // 2028 is a leap year: 1 January 2028 is read on 5 January 2029.
    const span = (Date.UTC(2029, 0, 6) - Date.UTC(2028, 0, 1)) / 1000;
    expect(DAY_TTL_SECONDS).toBeGreaterThan(span);
  });
});

describe("collectWrapped", () => {
  it("adds up one user's year", async () => {
    await harness();
    const { redis } = h.deps;
    await seedYear();
    await recordUpload(redis, "u1", 9, Date.UTC(2025, 11, 31)); // last year
    await recordCommandUse(redis, "wrapped", "u1", NOW); // not counted
    for (let i = 0; i < 5; i++) await recordUpload(redis, "u2", 1, NOW);
    await markUsageSince(redis, Date.UTC(2026, 8, 28));

    const s = await collectWrapped(redis, "u1", 2026, NOW);
    expect(s).toMatchObject({
      uploads: 4,
      bytes: 5000,
      images: 3,
      videos: 1,
      commands: 1,
      topCommands: [["gallery", 1]],
      activeDays: 4,
      longestStreak: 3,
      busiestDay: { date: "2026-10-10", uploads: 2 },
      busiestWeekday: 6,
      weekendShare: 0.75,
      rank: 2,
      uploaders: 2,
      since: Date.UTC(2026, 8, 28),
    });
    expect(s.months[9]).toBe(3);
    expect(s.months[10]).toBe(1);
    expect(s.days).toHaveLength(362);
    expect((await collectWrapped(redis, "u2", 2026, NOW)).rank).toBe(1);
  });

  it("still covers the whole year in January", async () => {
    await harness();
    await seedYear();
    const s = await collectWrapped(
      h.deps.redis,
      "u1",
      2026,
      Date.UTC(2027, 0, 5),
    );
    expect(s.days).toHaveLength(365);
    expect(s.uploads).toBe(4);
  });
});

describe("seedWrapped", () => {
  it("backfills yearly totals and media types once", async () => {
    await harness();
    const { redis } = h.deps;
    // Buckets as they were written before Wrapped existed.
    await redis.hset(USER_DAY_KEY("u1", "2026-10-01"), { uploads: 3 });
    await redis.hset(USER_DAY_KEY("u1", "2026-11-02"), { uploads: 2 });
    await redis.hset(USER_DAY_KEY("u2", "2026-11-02"), { "cmd:help": 1 });
    const file = (id: string, kind: "image" | "video", createdAt: number) =>
      saveRecord(redis, {
        id,
        name: "a",
        mime: "x",
        kind,
        size: 1,
        width: 1,
        height: 1,
        createdAt,
        expiresAt: 0,
        userId: "u1",
        channelId: "c",
      });
    await file("a", "image", Date.UTC(2026, 9, 1));
    await file("b", "video", Date.UTC(2026, 9, 1));
    await file("c", "image", Date.UTC(2026, 2, 1)); // no bucket that day

    expect(await seedWrapped(redis)).toBe(true);
    expect(await seedWrapped(redis)).toBe(false);
    expect(
      await redis.zrange(YEAR_UPLOADS_KEY(2026), 0, -1, "WITHSCORES"),
    ).toEqual(["u1", "5"]);
    expect(await redis.hgetall(USER_DAY_KEY("u1", "2026-10-01"))).toEqual({
      uploads: "3",
      images: "1",
      videos: "1",
    });
    expect(await redis.exists(USER_DAY_KEY("u1", "2026-03-01"))).toBe(0);
  });
});

describe("the alert", () => {
  it("sits on every command until Wrapped is opened", async () => {
    await harness();
    await seedYear();
    for (const name of ["help", "stats", "support", "dashboard", "gallery"]) {
      const { data } = await run(name);
      expect(data.content).toContain(ALERT);
      expect(data.embeds).toHaveLength(1);
      const button = data.components.at(-1).components[0];
      expect(button.custom_id).toBe("wrapped:open");
    }
    // The command's own buttons keep their place.
    const upload = await run("upload");
    expect(upload.data.components[0].components[0].label).toBe(
      "Open upload page",
    );

    await run("wrapped");
    const after = await run("help");
    expect(after.data.content).toBeUndefined();
    expect(after.data.components).toBeUndefined();
  });

  it("is per user, and stops when opened from the button too", async () => {
    await harness();
    await seedYear("u1");
    await seedYear("u2");
    const opened = await press("wrapped:open", "u1");
    expect(opened.type).toBe(4);
    expect(opened.data.flags).toBe(64);
    expect((await run("help", "u1")).data.content).toBeUndefined();
    expect((await run("help", "u2")).data.content).toContain(ALERT);
  });

  it("is absent outside the season", async () => {
    for (const now of [Date.UTC(2026, 11, 19, 23), Date.UTC(2027, 0, 6)]) {
      await harness(now);
      await seedYear();
      expect((await run("help")).data.content).toBeUndefined();
    }
  });

  it("is not shown to someone with nothing in that year", async () => {
    await harness(Date.UTC(2040, 0, 2));
    expect((await run("help", "newcomer")).data.content).toBeUndefined();
  });

  it("never costs the user their command", async () => {
    await harness();
    h.deps.redis.sismember = (async () => {
      throw new Error("redis down");
    }) as typeof h.deps.redis.sismember;
    expect((await run("help")).data.embeds).toHaveLength(1);
  });
});

describe("/wrapped", () => {
  it("is registered all year", () => {
    expect(COMMANDS.map((c) => c.name)).toContain("wrapped");
  });

  it("says when it opens outside the season", async () => {
    await harness(Date.UTC(2027, 5, 1));
    const { data } = await run("wrapped");
    expect(data.flags).toBe(64);
    expect(data.embeds[0].description).toContain(
      `<t:${Date.UTC(2027, 11, 20) / 1000}:D>`,
    );
  });

  it("does not show an empty recap", async () => {
    await harness();
    const { data } = await run("wrapped", "nobody");
    expect(data.embeds[0].title).toContain("No 2026 Wrapped yet");
  });

  it("pages through every card, each with a working image", async () => {
    await harness();
    await seedYear();
    let message = await run("wrapped");
    expect(message.type).toBe(4);
    expect(message.data.flags).toBe(64);
    expect(message.data.embeds[0].author.name).toBe("pat");

    const seen: string[] = [];
    for (let page = 0; page < SLIDES.length; page++) {
      const { embeds, components } = message.data;
      const url: string = embeds[0].image.url;
      seen.push(url.split("/").at(-1)!.replace(".gif", ""));
      const res = await h.app.fetch(new Request(url));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("image/gif");
      const image = Buffer.from(await res.arrayBuffer());
      expect(image.subarray(0, 6).toString()).toBe("GIF89a");

      const [back, count, next] = components[0].components;
      expect(back.disabled).toBe(page === 0);
      expect(count.label).toBe(`${page + 1} / ${SLIDES.length}`);
      const ids = components[0].components.map((b: any) => b.custom_id);
      expect(new Set(ids).size).toBe(ids.length);
      message = await press(next.custom_id);
      expect(message.type).toBe(7);
    }
    expect(seen).toEqual([...SLIDES]);
    // Next on the last card replays from the first.
    expect(message.data.embeds[0].image.url).toContain("/intro.gif");
  });

  it("says when counting began if that was partway through the year", async () => {
    await harness();
    await seedYear();
    await markUsageSince(h.deps.redis, Date.UTC(2026, 8, 28, 9));
    const { data } = await run("wrapped");
    expect(data.embeds[0].description).toContain("counting on 28 Sep 2026");
  });

  it("skips upload cards for someone who only ran commands", async () => {
    await harness();
    await recordCommandUse(h.deps.redis, "help", "u1", NOW);
    const s = await collectWrapped(h.deps.redis, "u1", 2026, NOW);
    expect(slidesFor(s)).toEqual([
      "intro",
      "days",
      "commands",
      "persona",
      "finale",
    ]);
    expect(personaOf(s).name).toBe("The Window Shopper");
  });

  it("shares one card publicly, with a way in for others", async () => {
    await harness();
    await seedYear();
    const { data } = await run("wrapped");
    const share = data.components[0].components.at(-1);
    const shared = await press(share.custom_id);
    expect(shared.type).toBe(4);
    expect(shared.data.flags).toBeUndefined();
    expect(shared.data.allowed_mentions).toEqual({ parse: [] });
    expect(shared.data.embeds[0].image.url).toContain("/intro.gif");
    expect(shared.data.components[0].components[0].custom_id).toBe(
      "wrapped:open",
    );
  });

  it("refuses someone else's buttons and stale ids", async () => {
    await harness();
    await seedYear();
    const { data } = await run("wrapped");
    for (const button of data.components[0].components.slice(2)) {
      const reply = await press(button.custom_id, "intruder");
      expect(reply.data.flags).toBe(64);
      expect(reply.data.embeds).toBeUndefined();
    }
    for (const id of ["wrapped", "wrapped:go:gone:1", "wrapped:nope:x:1"])
      expect((await press(id)).data.content).toContain("no longer");
  });

  it("404s for unknown cards", async () => {
    await harness();
    await recordCommandUse(h.deps.redis, "help", "u1", NOW);
    const { data } = await run("wrapped");
    const base = data.embeds[0].image.url.replace("intro.gif", "");
    // `uploads` exists, but not for a user without any.
    for (const url of [
      `${base}nope.gif`,
      `${base}uploads.gif`,
      "https://uploader.test/wrapped/unknown/intro.gif",
    ])
      expect((await h.app.fetch(new Request(url))).status).toBe(404);
  });
});

describe("card artwork", () => {
  const extreme: WrappedStats = {
    year: 2028,
    uploads: 1_234_567,
    bytes: 9.9e14,
    images: 1_000_000,
    videos: 1,
    commands: 9_999_999,
    topCommands: [
      ["dashboard", 9_999_999],
      ["upload", 1],
    ],
    activeDays: 366,
    longestStreak: 366,
    months: [0, 0, 0, 0, 0, 0, 0, 0, 1_234_567, 0, 0, 0],
    busiestDay: { date: "2028-09-01", uploads: 1_234_567 },
    busiestWeekday: 5,
    weekendShare: 0,
    days: "4".repeat(366),
    rank: 1,
    uploaders: 100_000,
    since: 0,
  };

  it("draws every card with extreme numbers in a leap year", async () => {
    for (const slide of SLIDES) {
      const gif = await renderCard(slide, extreme);
      // Discord's proxy gives up on slow or heavy images.
      expect(gif.length).toBeLessThan(1_000_000);
    }
  });
});

/** A plain GIF decoder, enough to check the encoder pixel for pixel. */
function decode(gif: Buffer) {
  const width = gif.readUInt16LE(6);
  const height = gif.readUInt16LE(8);
  const screen = new Uint8Array(width * height);
  const frames: Uint8Array[] = [];
  let at = 13 + 768;
  const blocks = () => {
    const parts: Buffer[] = [];
    while (gif[at]) {
      parts.push(gif.subarray(at + 1, at + 1 + gif[at]!));
      at += gif[at]! + 1;
    }
    at += 1;
    return Buffer.concat(parts);
  };
  while (gif[at] !== 0x3b) {
    if (gif[at] === 0x21) {
      at += 2;
      blocks();
      continue;
    }
    expect(gif[at]).toBe(0x2c);
    const [x, y, w] = [1, 3, 5].map((o) => gif.readUInt16LE(at + o));
    const min = gif[at + 10]!;
    at += 11;
    const data = blocks();
    const clear = 1 << min;
    let table: number[][] = [];
    let size = min + 1;
    let last: number[] | null = null;
    let bit = 0;
    let i = 0;
    for (;;) {
      let code = 0;
      for (let b = 0; b < size; b++, bit++)
        code |= ((data[bit >> 3]! >> (bit & 7)) & 1) << b;
      if (code === clear + 1) break;
      if (code === clear) {
        table = Array.from({ length: clear + 2 }, (_, n) => [n]);
        size = min + 1;
        last = null;
        continue;
      }
      const entry: number[] = table[code] ?? [...last!, last![0]!];
      if (last && table.length < 4096) table.push([...last, entry[0]!]);
      if (table.length === 1 << size && size < 12) size += 1;
      for (const value of entry) {
        const spot = (y! + Math.floor(i / w!)) * width + x! + (i % w!);
        if (value !== 0) screen[spot] = value;
        i += 1;
      }
      last = entry;
    }
    frames.push(screen.slice());
  }
  return { width, height, frames };
}

describe("encodeGif", () => {
  it("round-trips noise, small changes and still frames", async () => {
    const width = 90;
    const height = 70;
    // Noise overflows the 4096-code table, which exercises the reset.
    let seed = 7;
    const noise = Uint8Array.from({ length: width * height }, () => {
      seed = (seed * 48271) % 2147483647;
      return 1 + (seed % 255);
    });
    const nudged = noise.slice();
    nudged[5 * width + 9] = (nudged[5 * width + 9]! % 255) + 1;
    nudged[60 * width + 80] = (nudged[60 * width + 80]! % 255) + 1;
    const frames = [noise, nudged, nudged, noise];

    const gif = await encodeGif(frames, {
      width,
      height,
      scale: 2,
      palette: ["#000000", "#ff8000"],
      delay: 9,
    });
    expect([...gif.subarray(13, 19)]).toEqual([0, 0, 0, 255, 128, 0]);
    const out = decode(gif);
    expect([out.width, out.height]).toEqual([180, 140]);
    expect(out.frames).toHaveLength(4);
    out.frames.forEach((frame, n) => {
      for (let y = 0; y < 140; y++)
        for (let x = 0; x < 180; x++)
          if (frame[y * 180 + x] !== frames[n]![(y >> 1) * width + (x >> 1)])
            throw new Error(`frame ${n} differs at ${x},${y}`);
    });
  });
});
