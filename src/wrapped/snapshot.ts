import { createHmac } from "node:crypto";
import type { Redis } from "ioredis";
import type { Config } from "../config.js";
import type { WrappedStats } from "./stats.js";

/** Bump when the artwork changes, so Discord does not serve its cached copy. */
const ART_VERSION = 1;
/** Shared cards stay in channels, so their data outlives the season by a year. */
const SNAPSHOT_TTL_SECONDS = 400 * 86_400;
const OPENED_TTL_SECONDS = 60 * 86_400;

export const SNAPSHOT_KEY = (id: string) => `wrapped:card:${id}`;
/** Users who have opened a given year's edition. */
export const OPENED_KEY = (year: number) => `wrapped:${year}:opened`;

export interface Snapshot {
  userId: string;
  stats: WrappedStats;
}

/**
 * Freeze the numbers behind a set of cards, so paging through them never shows
 * two different totals, and give them the id used in the image URLs.
 *
 * The id is a keyed hash of the contents. It cannot be guessed from a user id,
 * and unchanged numbers get the same URL back, which Discord already has cached.
 */
export async function saveSnapshot(
  redis: Redis,
  config: Config,
  snapshot: Snapshot,
): Promise<string> {
  const json = JSON.stringify(snapshot);
  const id = createHmac("sha256", config.discordBotToken)
    .update(`wrapped:${ART_VERSION}:${json}`)
    .digest("base64url")
    .slice(0, 22);
  await redis.set(SNAPSHOT_KEY(id), json, "EX", SNAPSHOT_TTL_SECONDS);
  return id;
}

export async function loadSnapshot(
  redis: Redis,
  id: string,
): Promise<Snapshot | null> {
  const json = await redis.get(SNAPSHOT_KEY(id));
  return json ? (JSON.parse(json) as Snapshot) : null;
}

export async function markOpened(
  redis: Redis,
  year: number,
  userId: string,
): Promise<void> {
  await redis
    .multi()
    .sadd(OPENED_KEY(year), userId)
    .expire(OPENED_KEY(year), OPENED_TTL_SECONDS)
    .exec();
}

export async function hasOpened(
  redis: Redis,
  year: number,
  userId: string,
): Promise<boolean> {
  return (await redis.sismember(OPENED_KEY(year), userId)) === 1;
}
