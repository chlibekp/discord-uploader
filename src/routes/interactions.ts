import { Hono } from "hono";
import type { AppDeps } from "../app.js";
import { verifyInteractionSignature } from "../discord/verify.js";
import { createSession } from "../storage/sessions.js";
import { collectInfra } from "../infra.js";
import {
  brandedEmbed,
  buildInfraEmbed,
  formatBytes,
  formatPct,
  progressBar,
} from "../discord/embeds.js";
import { ttlValueToMs, describeTtl } from "../ttl.js";
import { deleteInteractionMessage } from "../discord/followup.js";
import { logCommandExecution } from "../discord/command-log.js";
import { hasVoted, voteUrl } from "../topgg.js";
import {
  deleteRecord,
  expireDue,
  getRecord,
  listUserFiles,
  userBytes,
} from "../storage/store.js";
import { checkRateLimit, minutesUntil } from "../storage/ratelimit.js";
import { getUsageStats, recordCommandUse } from "../storage/usage.js";
import { collectAdminStorage, listAdminUsers } from "../storage/admin.js";
import {
  buildAdminComponents,
  buildAdminEmbed,
  clampPage,
  isAdmin,
  isAdminPanel,
  type AdminData,
  type AdminPanel,
} from "../discord/admin.js";
import {
  OPEN_BUTTON_ID,
  buildCard,
  buildShared,
  closedEmbed,
  emptyEmbed,
  withAlert,
  type DiscordUser,
} from "../wrapped/messages.js";
import { currentSeason, type Season } from "../wrapped/season.js";
import {
  hasOpened,
  loadSnapshot,
  markOpened,
  saveSnapshot,
} from "../wrapped/snapshot.js";
import { collectWrapped, hasActivity, hasWrapped } from "../wrapped/stats.js";

const PING = 1;
const APPLICATION_COMMAND = 2;
const MESSAGE_COMPONENT = 3;

const PONG = 1;
const CHANNEL_MESSAGE_WITH_SOURCE = 4;
const DEFERRED_UPDATE_MESSAGE = 6;
const UPDATE_MESSAGE = 7;
const EPHEMERAL = 64;

const SUPPORT_URL = "https://imageuploader.xyz/support";
const DASHBOARD_URL = "https://u.imageuploader.xyz/dashboard";

export function interactionsRoutes(deps: AppDeps): Hono {
  const app = new Hono();

  app.post("/interactions", async (c) => {
    // Signature is checked against the exact bytes Discord signed, before the
    // body is parsed and before anything else touches the request.
    const rawBody = Buffer.from(await c.req.arrayBuffer());
    const valid = verifyInteractionSignature({
      publicKey: deps.config.discordPublicKey,
      signature: c.req.header("X-Signature-Ed25519"),
      timestamp: c.req.header("X-Signature-Timestamp"),
      rawBody,
    });
    if (!valid) {
      // Discord validates an endpoint by sending both a correctly signed PING
      // and a deliberately corrupted one, so a 401 here is expected traffic.
      // The key fingerprint is logged because a mismatch against the portal is
      // the usual reason a genuine PING gets rejected.
      console.warn(
        "Rejected interaction signature " +
          `(sig=${c.req.header("X-Signature-Ed25519") ? "present" : "missing"}, ` +
          `ts=${c.req.header("X-Signature-Timestamp") ? "present" : "missing"}, ` +
          `bytes=${rawBody.length}, ` +
          `publicKey=${deps.config.discordPublicKey.slice(0, 8)}…${deps.config.discordPublicKey.slice(-4)})`,
      );
      return c.body(null, 401);
    }

    let body: any;
    try {
      body = JSON.parse(rawBody.toString("utf8"));
    } catch {
      return c.json({ error: "Malformed JSON" }, 400);
    }

    if (body.type === PING) return c.json({ type: PONG });

    if (body.type === MESSAGE_COMPONENT) {
      return c.json(await handleComponent(deps, body));
    }

    const command: string | undefined = body.data?.name;
    if (
      body.type !== APPLICATION_COMMAND ||
      (command !== "upload" &&
        command !== "gallery" &&
        command !== "help" &&
        command !== "info" &&
        command !== "stats" &&
        command !== "support" &&
        command !== "dashboard" &&
        command !== "wrapped" &&
        command !== "admin")
    ) {
      return c.json({ error: "Unsupported interaction" }, 400);
    }

    const userId: string | undefined = body.member?.user?.id ?? body.user?.id;
    const channelId: string | undefined = body.channel_id;

    // /admin is registered to one guild, which hides it from other people's
    // command pickers but does not stop anyone in that guild from invoking it.
    // The id check is what actually enforces access, and the refusal is
    // deliberately vague so the command's existence stays uninteresting.
    if (command === "admin" && !isAdmin(deps.config, userId)) {
      console.warn(`Rejected /admin from ${userId ?? "unknown user"}`);
      return c.json(ephemeral("That command is not available to you."));
    }

    // Counted for every accepted command, including the ones that reply without
    // touching storage. A broken counter must not cost the user their command,
    // so a failure here is logged and swallowed.
    try {
      await recordCommandUse(deps.redis, command, userId);
    } catch (err) {
      console.error(`Failed to record usage for /${command}:`, err);
    }

    const username: string =
      body.member?.user?.username ?? body.user?.username ?? "unknown";
    void logCommandExecution(deps.config, username, command, deps.fetch);

    if (command === "wrapped") {
      return c.json(await openWrapped(deps, invoker(body)));
    }

    // Anyone who has not opened this year's Wrapped is told about it on top of
    // whatever they asked for.
    const season = await unopenedSeason(deps, userId);
    const reply = (payload: ReturnType<typeof embedReply>) =>
      c.json(season ? withAlert(payload, season) : payload);

    if (command === "admin") {
      return reply(embedReply(...(await renderAdmin(deps, "users", 0))));
    }

    if (command === "help") {
      return reply(
        embedReply(
          brandedEmbed({
            title: "📤 ImageUploader — Commands",
            description: [
              "`/upload` — Upload an image or video (optional `ttl` to auto-delete)",
              "`/gallery` — Browse everything you have uploaded",
              "`/stats` — Show how much you have stored",
              "`/info` — Show infrastructure, resource usage, installs, and bot usage",
              "`/dashboard` — Get a link to your dashboard",
              "`/wrapped` — Your year in uploads (20 December to 5 January)",
              "`/support` — Get a link to the support page",
              "`/help` — Show this help message",
            ].join("\n"),
          }),
        ),
      );
    }

    if (command === "support") {
      return reply(
        embedReply(
          brandedEmbed({
            title: "🆘 ImageUploader — Support",
            description: `Need a hand? Visit the [support page](${SUPPORT_URL}).`,
          }),
          [
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 5,
                  label: "Open support page",
                  url: SUPPORT_URL,
                },
              ],
            },
          ],
        ),
      );
    }

    if (command === "dashboard") {
      return reply(
        embedReply(
          brandedEmbed({
            title: "🗂️ ImageUploader — Dashboard",
            description: `Manage your uploads on the [dashboard](${DASHBOARD_URL}).`,
          }),
          [
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 5,
                  label: "Open dashboard",
                  url: DASHBOARD_URL,
                },
              ],
            },
          ],
        ),
      );
    }

    if (command === "info") {
      const [report, usage] = await Promise.all([
        collectInfra(deps.config.dataDir, deps.config.discordBotToken),
        getUsageStats(deps.redis),
      ]);
      return reply(embedReply(buildInfraEmbed(report, usage)));
    }

    if (!userId || !channelId) {
      return reply(
        ephemeral("Could not determine who or where you are. Try again."),
      );
    }

    if (command === "stats") {
      await expireDue(deps.redis, deps.config);
      const files = await listUserFiles(deps.redis, userId, 1000);
      const used = await userBytes(deps.redis, userId);
      const quota = deps.config.maxUserBytes;
      const pct = quota > 0 ? (used / quota) * 100 : 0;
      if (files.length === 0) {
        return reply(
          embedReply(
            brandedEmbed({
              title: "📊 ImageUploader — Your storage",
              description:
                `You have nothing stored yet. Quota: **${formatBytes(quota)}**.\n` +
                "```\n" +
                progressBar(0) +
                "\n```",
            }),
          ),
        );
      }
      const times = files.map((f) => f.createdAt).sort((a, b) => a - b);
      const soonest = files
        .filter((f) => f.expiresAt > 0)
        .map((f) => f.expiresAt)
        .sort((a, b) => a - b)[0];
      const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
      return reply(
        embedReply(
          brandedEmbed({
            title: "📊 ImageUploader — Your storage",
            description:
              `You've used **${formatBytes(used)}** of **${formatBytes(quota)}** ` +
              `(${formatPct(pct)}) across **${files.length}** file${files.length === 1 ? "" : "s"}.\n` +
              "```\n" +
              progressBar(pct) +
              "\n```",
            fields: [
              { name: "Files", value: String(files.length), inline: true },
              {
                name: "Used",
                value: `${formatBytes(used)} / ${formatBytes(quota)}`,
                inline: true,
              },
              { name: "Oldest", value: day(times[0]!), inline: true },
              {
                name: "Newest",
                value: day(times[times.length - 1]!),
                inline: true,
              },
              {
                name: "Next auto-delete",
                value: soonest ? day(soonest) : "none scheduled",
                inline: true,
              },
            ],
          }),
        ),
      );
    }

    // The vote lock only applies while a Top.gg token is configured. Admins
    // skip it so the bot stays usable for whoever runs it.
    if (
      command === "upload" &&
      deps.config.topggToken &&
      !isAdmin(deps.config, userId) &&
      !(await hasVoted(deps.redis, deps.config, userId, deps.fetch))
    ) {
      return reply(
        embedReply(
          brandedEmbed({
            title: "🗳️ ImageUploader — Vote to upload",
            description:
              "Vote for the bot on top.gg to unlock `/upload` for 12 hours, " +
              "then run `/upload` again.",
          }),
          [
            {
              type: 1,
              components: [
                {
                  type: 2,
                  style: 5,
                  label: "Vote on top.gg",
                  url: voteUrl(deps.config),
                },
              ],
            },
          ],
        ),
      );
    }

    // Minting a session is the abuse surface here: each one is a fresh
    // ephemeral link, so this is checked before creating one rather than
    // after, and the reply looks exactly like the normal command reply.
    const limit = await checkRateLimit(
      deps.redis,
      "session",
      userId,
      deps.config.rateLimitSessionsPerHour,
    );
    if (!limit.allowed) {
      return reply(
        ephemeral(
          `You're opening links too quickly. Try again in ${minutesUntil(limit.resetAt)} minute(s).`,
        ),
      );
    }

    const ttlMs =
      command === "upload"
        ? ttlValueToMs(
            (
              body.data?.options as
                { name: string; value: string }[] | undefined
            )?.find((o) => o.name === "ttl")?.value,
          )
        : 0;

    let session;
    try {
      session = await createSession(deps.redis, {
        kind: command === "gallery" ? "gallery" : "upload",
        userId,
        channelId,
        guildId: body.guild_id ?? "",
        interactionToken: body.token,
        ttlMs,
      });
    } catch (err) {
      console.error(`Failed to create ${command} session:`, err);
      return c.json({ error: "Session store unavailable" }, 503);
    }

    const minutes = Math.floor(
      (session.expiresAt - session.createdAt) / 60_000,
    );
    const gallery = session.kind === "gallery";
    const url = `${deps.config.publicUrl}/${gallery ? "g" : "u"}/${session.sid}`;

    return reply(
      embedReply(
        brandedEmbed({
          title: gallery
            ? "🖼 ImageUploader — Gallery"
            : "📥 ImageUploader — Upload",
          description: gallery
            ? `Your uploads are behind the link below. ` +
              `It opens once and expires in **${minutes} minutes**.`
            : `Open the link below to upload an image or video. ` +
              `The link works once and expires in **${minutes} minutes**. ` +
              `Uploaded file ${describeTtl(session.ttlMs)}.`,
        }),
        [
          {
            type: 1,
            components: [
              {
                type: 2,
                style: 5,
                label: gallery ? "Open gallery" : "Open upload page",
                url,
              },
              // Only offered when sign-in works, so the link never dead-ends.
              ...(deps.config.discordClientSecret
                ? [
                    {
                      type: 2,
                      style: 5,
                      label: "Open dashboard",
                      url: `${deps.config.publicUrl}/dashboard`,
                    },
                  ]
                : []),
            ],
          },
        ],
      ),
    );
  });

  return app;
}

interface InteractionReply {
  type: number;
  data: Record<string, unknown>;
}

// Discord renders "-# " prefixed lines as small, muted subtext, which keeps
// the support link readable without competing with the actual reply.
const SUPPORT_NOTE = "-# Need help? https://imageuploader.xyz/support";

function ephemeral(content: string): InteractionReply {
  return {
    type: CHANNEL_MESSAGE_WITH_SOURCE,
    data: { flags: EPHEMERAL, content: `${content}\n${SUPPORT_NOTE}` },
  };
}

function embedReply(embed: unknown, components?: unknown[]): InteractionReply {
  return {
    type: CHANNEL_MESSAGE_WITH_SOURCE,
    data: {
      flags: EPHEMERAL,
      embeds: [embed],
      ...(components ? { components } : {}),
    },
  };
}

/**
 * The Delete button on a posted upload. Only the original uploader may spend it;
 * anyone else gets a private notice and the message is left untouched. On
 * success the file is removed and the whole channel message is deleted.
 */
async function handleComponent(deps: AppDeps, body: any) {
  const [action, id, extra] = String(body.data?.custom_id ?? "").split(":");

  if (action === "admin") {
    const userId: string | undefined = body.member?.user?.id ?? body.user?.id;
    if (!isAdmin(deps.config, userId)) {
      return ephemeral("That command is not available to you.");
    }
    if (!id || !isAdminPanel(id)) {
      return ephemeral("That button no longer does anything.");
    }
    const [embed, components] = await renderAdmin(deps, id, Number(extra) || 0);
    return {
      type: UPDATE_MESSAGE,
      data: { flags: EPHEMERAL, embeds: [embed], components },
    };
  }

  if (action === "wrapped") return handleWrappedButton(deps, body);

  if (action !== "del" || !id) {
    return ephemeral("That button no longer does anything.");
  }

  const userId: string | undefined = body.member?.user?.id ?? body.user?.id;
  const record = await getRecord(deps.redis, id);

  if (record && (!userId || record.userId !== userId)) {
    return ephemeral("Only the person who uploaded this can delete it.");
  }

  // A component interaction must be acknowledged within 3 seconds. Deleting the
  // file and calling Discord back to remove the message both take longer than
  // that budget allows, so they run after the ack rather than before it.
  void finishButtonDelete(deps, body.token, id, record !== null).catch(
    (err) => {
      console.error(`Delete-button cleanup failed for ${id}:`, err);
    },
  );

  return { type: DEFERRED_UPDATE_MESSAGE };
}

/** In a server the user sits under `member`; in a DM it is at the top level. */
function invoker(body: any): DiscordUser | undefined {
  return body.member?.user ?? body.user;
}

const clock = (deps: AppDeps) => (deps.now ?? Date.now)();

/** The running season, if this user has a recap in it and has not seen it. */
async function unopenedSeason(
  deps: AppDeps,
  userId: string | undefined,
): Promise<Season | null> {
  const now = clock(deps);
  const season = currentSeason(now);
  if (!season || !userId) return null;
  try {
    if (await hasOpened(deps.redis, season.year, userId)) return null;
    return (await hasWrapped(deps.redis, userId, season.year, now))
      ? season
      : null;
  } catch (err) {
    // The alert is a garnish; the command it sits on must still be answered.
    console.error("Failed to check for an unopened Wrapped:", err);
    return null;
  }
}

/** /wrapped itself, the alert's button, and "Open mine" on a shared card. */
async function openWrapped(
  deps: AppDeps,
  user: DiscordUser | undefined,
): Promise<InteractionReply> {
  const now = clock(deps);
  const season = currentSeason(now);
  if (!season) return embedReply(closedEmbed(now));
  if (!user?.id) {
    return ephemeral("Could not determine who you are. Try again.");
  }

  const stats = await collectWrapped(deps.redis, user.id, season.year, now);
  if (!hasActivity(stats)) return embedReply(emptyEmbed(season));

  const snapshot = { userId: user.id, stats };
  const id = await saveSnapshot(deps.redis, deps.config, snapshot);
  await markOpened(deps.redis, season.year, user.id);
  return {
    type: CHANNEL_MESSAGE_WITH_SOURCE,
    data: {
      flags: EPHEMERAL,
      ...buildCard(deps.config, id, snapshot, 0, user),
    },
  };
}

async function handleWrappedButton(
  deps: AppDeps,
  body: any,
): Promise<InteractionReply> {
  const customId = String(body.data?.custom_id);
  const user = invoker(body);
  if (customId === OPEN_BUTTON_ID) return openWrapped(deps, user);

  const [, action, id, page] = customId.split(":");
  const snapshot =
    id && (action === "go" || action === "share")
      ? await loadSnapshot(deps.redis, id)
      : null;
  // Paging works from the snapshot, so an open recap survives the season's end.
  if (!id || !user || snapshot?.userId !== user.id) {
    return ephemeral("That button no longer does anything.");
  }

  if (action === "share") {
    // Not ephemeral: this is the one Wrapped reply meant for the channel.
    return {
      type: CHANNEL_MESSAGE_WITH_SOURCE,
      data: buildShared(deps.config, id, snapshot, Number(page)),
    };
  }
  return {
    type: UPDATE_MESSAGE,
    data: buildCard(deps.config, id, snapshot, Number(page), user),
  };
}

async function finishButtonDelete(
  deps: AppDeps,
  interactionToken: string,
  id: string,
  hadRecord: boolean,
): Promise<void> {
  if (hadRecord) {
    await deleteRecord(deps.redis, deps.config, id);
    console.log(`Deleted ${id} via the message button`);
  }
  await deleteInteractionMessage(deps.config, interactionToken, deps.fetch);
}

/**
 * Build one admin panel. The data is read fresh on every button press, so the
 * dashboard never shows a stale snapshot from when it was first opened.
 *
 * The system panel is the only expensive one — it samples the cgroup over
 * 200ms and asks Discord for the install count — so it is only collected when
 * that panel is actually being shown.
 */
async function renderAdmin(
  deps: AppDeps,
  panel: AdminPanel,
  requestedPage: number,
): Promise<[unknown, unknown[]]> {
  const [users, usage, infra] = await Promise.all([
    listAdminUsers(deps.redis),
    getUsageStats(deps.redis),
    panel === "system"
      ? collectInfra(deps.config.dataDir, deps.config.discordBotToken)
      : Promise.resolve(undefined),
  ]);
  const storage = await collectAdminStorage(deps.redis, users);

  const data: AdminData = { users, storage, usage, infra };
  const page = clampPage(requestedPage, users.length);

  return [
    buildAdminEmbed(panel, page, data, deps.config),
    buildAdminComponents(panel, page, users.length),
  ];
}
