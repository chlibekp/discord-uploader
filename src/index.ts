import { serve } from "@hono/node-server";
import { Redis } from "ioredis";
import { createApp } from "./app.js";
import { ConfigError, loadConfig } from "./config.js";
import { publishCommands } from "./discord/register.js";
import { startDailyUserCountPush } from "./stats-push.js";
import { reconcile } from "./storage/lru.js";
import { ensureDataDir, verifyDataDirWritable } from "./storage/store.js";
import { markUsageSince, seedUsageFromFiles } from "./storage/usage.js";
import { loadWebRenderer } from "./web/mount.js";
import { seedWrapped } from "./wrapped/stats.js";

/**
 * Each boot step is announced before it runs. A crash here means the platform
 * reports "connection refused" with no other clue, so the last line in the log
 * has to identify which dependency failed.
 */
async function main() {
  console.log("Loading configuration");
  const config = loadConfig();
  console.log(
    `Config OK: port=${config.port} dataDir=${config.dataDir} publicUrl=${config.publicUrl}`,
  );
  // The Ed25519 public key is not a secret, and a mismatch against the Developer
  // Portal is the usual cause of a failed interactions endpoint validation.
  console.log(
    `Discord app ${config.discordAppId}, public key ${config.discordPublicKey}`,
  );
  console.log(
    `Interactions endpoint should be set to ${config.publicUrl}/interactions`,
  );

  console.log(`Connecting to Redis at ${redacted(config.redisUrl)}`);
  const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });
  redis.on("error", (err: Error) => console.error("Redis error:", err.message));
  await redis.ping();
  console.log("Redis OK");

  console.log(`Preparing data directory ${config.dataDir}`);
  await ensureDataDir(config);
  await verifyDataDirWritable(config);
  await reconcile(redis, config);

  await markUsageSince(redis);
  const seeded = await seedUsageFromFiles(redis);
  if (seeded !== null)
    console.log(`Seeded per-user usage from ${seeded} stored files`);
  // After the usage seed, whose buckets it totals, and before any upload.
  if (await seedWrapped(redis)) console.log("Seeded Wrapped yearly totals");

  console.log("Loading web pages");
  const web = await loadWebRenderer();
  const app = createApp({ config, redis, fetch, web });

  serve({ fetch: app.fetch, port: config.port }, (info) => {
    console.log(`Listening on :${info.port}, public URL ${config.publicUrl}`);
    // Only now, so a new command is never offered before it can be answered.
    // Not awaited: it retries for a while, and existing commands work meanwhile.
    void publishCommands(config);
  });

  startDailyUserCountPush(redis, fetch);

  const shutdown = async () => {
    console.log("Shutting down");
    await redis.quit().catch(() => {});
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

/** Keep credentials out of the logs while still showing which host was used. */
function redacted(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.protocol}//${parsed.hostname}:${parsed.port || "6379"}`;
  } catch {
    return "<unparseable REDIS_URL>";
  }
}

main().catch((err) => {
  if (err instanceof ConfigError)
    console.error(`Configuration error: ${err.message}`);
  else console.error("Startup failed:", err);
  process.exit(1);
});
