import type { Config } from "../config.js";
import { TTL_OPTIONS } from "../ttl.js";

// 0 = guild install, 1 = user install. Both, so the commands follow the user.
const INTEGRATION_TYPES = [0, 1];
// 0 = guild, 1 = bot DM, 2 = private channel (DMs and group DMs).
const CONTEXTS = [0, 1, 2];

export const UPLOAD_COMMAND = {
  name: "upload",
  description: "Upload an image or video",
  type: 1,
  integration_types: INTEGRATION_TYPES,
  contexts: CONTEXTS,
  options: [
    {
      // 3 = STRING. Choice values are the ttl keys shared with src/ttl.ts.
      type: 3,
      name: "ttl",
      description: "When to auto-delete this upload (default: 30 days)",
      required: false,
      choices: TTL_OPTIONS.map((o) => ({ name: o.name, value: o.value })),
    },
  ],
} as const;

export const GALLERY_COMMAND = {
  name: "gallery",
  description: "Browse everything you have uploaded",
  type: 1,
  integration_types: INTEGRATION_TYPES,
  contexts: CONTEXTS,
} as const;

export const HELP_COMMAND = {
  name: "help",
  description: "Show available commands",
  type: 1,
  integration_types: INTEGRATION_TYPES,
  contexts: CONTEXTS,
} as const;

export const INFO_COMMAND = {
  name: "info",
  description: "Show infrastructure, resource usage, installs, and bot usage",
  type: 1,
  integration_types: INTEGRATION_TYPES,
  contexts: CONTEXTS,
} as const;

export const STATS_COMMAND = {
  name: "stats",
  description: "Show how much you have stored",
  type: 1,
  integration_types: INTEGRATION_TYPES,
  contexts: CONTEXTS,
} as const;

export const SUPPORT_COMMAND = {
  name: "support",
  description: "Get a link to the support page",
  type: 1,
  integration_types: INTEGRATION_TYPES,
  contexts: CONTEXTS,
} as const;

export const DASHBOARD_COMMAND = {
  name: "dashboard",
  description: "Get a link to your dashboard",
  type: 1,
  integration_types: INTEGRATION_TYPES,
  contexts: CONTEXTS,
} as const;

/**
 * Registered all year although it only opens for the holidays: registration
 * happens at boot, and the season must not depend on a restart landing in it.
 */
export const WRAPPED_COMMAND = {
  name: "wrapped",
  description: "Your year in uploads, open from 20 December to 5 January",
  type: 1,
  integration_types: INTEGRATION_TYPES,
  contexts: CONTEXTS,
} as const;

/**
 * Guild-scoped, so it is only visible in the operator's own server. Discord has
 * no per-user command visibility, so the handler checks the invoking user id as
 * well; the guild scope only keeps it out of everyone else's command picker.
 */
export const ADMIN_COMMAND = {
  name: "admin",
  description: "Operator dashboard",
  type: 1,
} as const;

export const COMMANDS = [
  UPLOAD_COMMAND,
  GALLERY_COMMAND,
  HELP_COMMAND,
  INFO_COMMAND,
  STATS_COMMAND,
  SUPPORT_COMMAND,
  DASHBOARD_COMMAND,
  WRAPPED_COMMAND,
];

/**
 * Overwrite the application's global commands. PUT is a full replace, so this is
 * idempotent and safe to run on every boot.
 *
 * A failure is reported but never fatal: previously registered commands keep
 * working, and refusing to start over a transient Discord 5xx would take the
 * whole service down for no gain. `publishCommands` tries again instead.
 */
export async function registerCommands(
  config: Config,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const url = `https://discord.com/api/v10/applications/${config.discordAppId}/commands`;

  try {
    const res = await fetchImpl(url, {
      method: "PUT",
      headers: {
        Authorization: `Bot ${config.discordBotToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(COMMANDS),
    });

    if (!res.ok) {
      console.error(
        `Command registration failed: ${res.status} ${await res.text()}`,
      );
      return false;
    }
    console.log(
      `Registered global commands: ${COMMANDS.map((c) => `/${c.name}`).join(", ")}`,
    );
    return true;
  } catch (err) {
    console.error("Command registration request failed:", err);
    return false;
  }
}

/**
 * Register /admin to the operator's guild. Guild commands propagate instantly
 * and are invisible everywhere else, which is the closest Discord gets to a
 * command only one person can see.
 *
 * No ADMIN_GUILD_ID means the feature is simply off. Like the global
 * registration, a failure is reported but never fatal.
 */
export async function registerAdminCommand(
  config: Config,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!config.adminGuildId) {
    console.log("ADMIN_GUILD_ID unset: skipping /admin registration");
    return false;
  }

  const url =
    `https://discord.com/api/v10/applications/${config.discordAppId}` +
    `/guilds/${config.adminGuildId}/commands`;

  try {
    const res = await fetchImpl(url, {
      method: "PUT",
      headers: {
        Authorization: `Bot ${config.discordBotToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([ADMIN_COMMAND]),
    });

    if (!res.ok) {
      console.error(
        `Admin command registration failed: ${res.status} ${await res.text()}`,
      );
      return false;
    }
    console.log(`Registered /admin in guild ${config.adminGuildId}`);
    return true;
  } catch (err) {
    console.error("Admin command registration request failed:", err);
    return false;
  }
}

/** Waits between attempts: about half an hour in total. */
const RETRY_DELAYS_MS = [5_000, 15_000, 60_000, 300_000, 1_500_000];

/**
 * Publish every command as part of a deploy. New commands only reach Discord
 * here, so a failed attempt is retried rather than left for the next deploy.
 * Resolves to whether everything was published in the end.
 */
export async function publishCommands(
  config: Config,
  fetchImpl: typeof fetch = fetch,
  delays: readonly number[] = RETRY_DELAYS_MS,
): Promise<boolean> {
  let globalDone = false;
  // Without a guild there is nothing to publish, which is not a failure.
  let adminDone = !config.adminGuildId;
  if (adminDone) console.log("ADMIN_GUILD_ID unset: /admin is not registered");

  for (let attempt = 0; ; attempt++) {
    globalDone ||= await registerCommands(config, fetchImpl);
    adminDone ||= await registerAdminCommand(config, fetchImpl);
    if (globalDone && adminDone) return true;

    const delay = delays[attempt];
    if (delay === undefined) {
      console.error("Giving up on publishing commands until the next boot");
      return false;
    }
    console.warn(`Publishing commands again in ${delay / 1000}s`);
    await new Promise((resolve) => setTimeout(resolve, delay).unref());
  }
}
