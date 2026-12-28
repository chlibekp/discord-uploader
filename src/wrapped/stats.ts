import type { Redis } from "ioredis";
import { unwrapResult } from "../storage/redis-result.js";
import { LRU_KEY, getRecord } from "../storage/store.js";
import {
  USAGE_SINCE_KEY,
  USER_DAY_KEY,
  YEAR_UPLOADS_KEY,
  DAY_TTL_SECONDS,
  utcDay,
} from "../storage/usage.js";

const DAY_MS = 86_400_000;
const TOP_COMMANDS = 5;

/** Everything the cards draw. Plain JSON, because it is stored as a snapshot. */
export interface WrappedStats {
  year: number;
  uploads: number;
  bytes: number;
  /** Counted per kind only since Wrapped shipped, so these may not add up to `uploads`. */
  images: number;
  videos: number;
  commands: number;
  /** Highest first, at most five. */
  topCommands: [name: string, count: number][];
  activeDays: number;
  longestStreak: number;
  /** Uploads per month, January first. */
  months: number[];
  busiestDay: { date: string; uploads: number } | null;
  /** 0 = Sunday, or null without uploads. */
  busiestWeekday: number | null;
  /** Share of uploads made on a Saturday or Sunday, 0 to 1. */
  weekendShare: number;
  /** One digit per day of the year, 0 (nothing) to 4; stops at the last day read. */
  days: string;
  /** 1 = most uploads of anyone this year; 0 without uploads. */
  rank: number;
  uploaders: number;
  /** When counting began, if that was partway through this year; otherwise 0. */
  since: number;
}

export function hasActivity(stats: WrappedStats): boolean {
  return stats.uploads > 0 || stats.commands > 0;
}

/** Every date of `year` up to `now`, as YYYY-MM-DD. */
function datesOf(year: number, now: number): string[] {
  const end = Math.min(Date.UTC(year + 1, 0, 1) - 1, now);
  const dates: string[] = [];
  for (let ms = Date.UTC(year, 0, 1); ms <= end; ms += DAY_MS)
    dates.push(utcDay(ms));
  return dates;
}

/** Index of the largest value, or -1 when every value is 0. */
function peak(values: number[]): number {
  const max = Math.max(0, ...values);
  return max === 0 ? -1 : values.indexOf(max);
}

/**
 * One user's year, read from the daily usage buckets. Running /wrapped is left
 * out of the command counts: looking at the recap should not change it.
 */
export async function collectWrapped(
  redis: Redis,
  userId: string,
  year: number,
  now: number,
): Promise<WrappedStats> {
  const dates = datesOf(year, now);
  const totals = YEAR_UPLOADS_KEY(year);
  const pipe = redis.pipeline();
  for (const date of dates) pipe.hgetall(USER_DAY_KEY(userId, date));
  pipe.zscore(totals, userId);
  pipe.zcard(totals);
  pipe.get(USAGE_SINCE_KEY);
  const results = await pipe.exec();
  if (!results) throw new Error("Redis pipeline returned no results");

  const months = new Array<number>(12).fill(0);
  const weekdays = new Array<number>(7).fill(0);
  const perDayUploads: number[] = [];
  const perDayActivity: number[] = [];
  const byCommand = new Map<string, number>();
  let uploads = 0;
  let bytes = 0;
  let images = 0;
  let videos = 0;
  let commands = 0;

  dates.forEach((date, i) => {
    const raw = unwrapResult<Record<string, string>>(results[i]);
    const dayUploads = Number(raw.uploads ?? 0);
    let activity = dayUploads;
    for (const [field, value] of Object.entries(raw)) {
      if (!field.startsWith("cmd:") || field === "cmd:wrapped") continue;
      const name = field.slice(4);
      const count = Number(value);
      byCommand.set(name, (byCommand.get(name) ?? 0) + count);
      commands += count;
      activity += count;
    }
    uploads += dayUploads;
    bytes += Number(raw.bytes ?? 0);
    images += Number(raw.images ?? 0);
    videos += Number(raw.videos ?? 0);
    const day = new Date(`${date}T00:00:00Z`);
    months[day.getUTCMonth()]! += dayUploads;
    weekdays[day.getUTCDay()]! += dayUploads;
    perDayUploads.push(dayUploads);
    perDayActivity.push(activity);
  });

  let streak = 0;
  let longestStreak = 0;
  for (const activity of perDayActivity) {
    streak = activity > 0 ? streak + 1 : 0;
    longestStreak = Math.max(longestStreak, streak);
  }

  const busiest = Math.max(0, ...perDayActivity);
  const days = perDayActivity
    .map((n) => (n === 0 ? 0 : Math.max(1, Math.ceil((n / busiest) * 4))))
    .join("");

  const score = Number(unwrapResult<string | null>(results[dates.length]) ?? 0);
  const uploaders = Number(unwrapResult<number>(results[dates.length + 1]));
  const since = Number(
    unwrapResult<string | null>(results[dates.length + 2]) ?? 0,
  );
  // Ties share the better rank, so nobody is told they lost to an equal.
  const ahead = score > 0 ? await redis.zcount(totals, `(${score}`, "+inf") : 0;

  const topDay = peak(perDayUploads);
  const topWeekday = peak(weekdays);
  return {
    year,
    uploads,
    bytes,
    images,
    videos,
    commands,
    topCommands: [...byCommand]
      .sort((a, b) => b[1] - a[1])
      .slice(0, TOP_COMMANDS),
    activeDays: perDayActivity.filter((n) => n > 0).length,
    longestStreak,
    months,
    busiestDay:
      topDay < 0
        ? null
        : { date: dates[topDay]!, uploads: perDayUploads[topDay]! },
    busiestWeekday: topWeekday < 0 ? null : topWeekday,
    weekendShare: uploads > 0 ? (weekdays[0]! + weekdays[6]!) / uploads : 0,
    days,
    rank: score > 0 ? ahead + 1 : 0,
    uploaders,
    since: since > Date.UTC(year, 0, 1) ? since : 0,
  };
}

/** Whether there is anything to show, without reading a single bucket. */
export async function hasWrapped(
  redis: Redis,
  userId: string,
  year: number,
  now: number,
): Promise<boolean> {
  const keys = datesOf(year, now).map((date) => USER_DAY_KEY(userId, date));
  return (await redis.exists(...keys)) > 0;
}

export const WRAPPED_SEEDED_KEY = "wrapped:seeded:v1";

/**
 * One-time backfill for the year Wrapped shipped in: the per-user yearly totals
 * from the day buckets, and the image/video split from files still stored.
 *
 * It writes absolute values and sets its marker last, so a boot that dies
 * halfway simply redoes it. That is only safe before the server takes uploads.
 */
export async function seedWrapped(redis: Redis): Promise<boolean> {
  if (await redis.exists(WRAPPED_SEEDED_KEY)) return false;

  const buckets = new Set<string>();
  let cursor = "0";
  do {
    const [next, keys] = await redis.scan(
      cursor,
      "MATCH",
      USER_DAY_KEY("*", "*"),
      "COUNT",
      500,
    );
    cursor = next;
    for (const key of keys) buckets.add(key);
  } while (cursor !== "0");

  const totals = new Map<string, Map<string, number>>();
  for (const key of buckets) {
    const uploads = Number((await redis.hget(key, "uploads")) ?? 0);
    const [, userId, date] = /^usage:(.+):d:(.+)$/.exec(key) ?? [];
    if (!uploads || !userId || !date) continue;
    const year = date.slice(0, 4);
    const users = totals.get(year) ?? new Map<string, number>();
    users.set(userId, (users.get(userId) ?? 0) + uploads);
    totals.set(year, users);
  }
  for (const [year, users] of totals) {
    const key = YEAR_UPLOADS_KEY(year);
    for (const [userId, uploads] of users)
      await redis.zadd(key, uploads, userId);
    await redis.expire(key, DAY_TTL_SECONDS);
  }

  const media = new Map<string, { images: number; videos: number }>();
  for (const id of await redis.zrange(LRU_KEY, 0, -1)) {
    const record = await getRecord(redis, id);
    if (!record?.userId) continue;
    const key = USER_DAY_KEY(record.userId, utcDay(record.createdAt));
    // Creating a bucket here would leave one with no uploads and no expiry.
    if (!buckets.has(key)) continue;
    const split = media.get(key) ?? { images: 0, videos: 0 };
    split[record.kind === "video" ? "videos" : "images"] += 1;
    media.set(key, split);
  }
  for (const [key, split] of media) await redis.hset(key, split);

  await redis.set(WRAPPED_SEEDED_KEY, "1");
  return true;
}
