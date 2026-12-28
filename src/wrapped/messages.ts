import type { Config } from "../config.js";
import { brandedEmbed, formatBytes, type Embed } from "../discord/embeds.js";
import { utcDay } from "../storage/usage.js";
import { monthName, shortDate } from "./art/cards.js";
import { nextSeason, type Season } from "./season.js";
import { personaOf, slidesFor, type Slide } from "./slides.js";
import type { Snapshot } from "./snapshot.js";
import type { WrappedStats } from "./stats.js";

const GOLD = 0xf5c518;
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

/** Pressed from the alert and from shared cards; opens the presser's own recap. */
export const OPEN_BUTTON_ID = "wrapped:open";

export interface DiscordUser {
  id: string;
  username?: string;
  global_name?: string | null;
  avatar?: string | null;
}

const num = (n: number) => n.toLocaleString("en-US");
const some = (n: number, one: string) =>
  `**${num(n)}** ${one}${n === 1 ? "" : "s"}`;

export function cardUrl(config: Config, id: string, slide: Slide): string {
  return `${config.publicUrl}/wrapped/${id}/${slide}.gif`;
}

/**
 * The words around each card. They repeat its figures, so the recap still works
 * with a screen reader or when the image does not load.
 */
function caption(slide: Slide, s: WrappedStats): [string, string] {
  switch (slide) {
    case "intro":
      return [
        `🎆 Your ${s.year} Wrapped`,
        "The countdown is on, the robot found a hat, and your year is ready. Press **Next** to begin.",
      ];
    case "uploads":
      return [
        "📤 You kept the uploads coming",
        `${some(s.uploads, "file")} this year.` +
          (s.rank > 0 && s.uploaders > 1
            ? ` That puts you at **#${num(s.rank)}** of ${num(s.uploaders)} uploaders.`
            : ""),
      ];
    case "data":
      return [
        "🥂 A toast to your data",
        `You sent **${formatBytes(s.bytes)}**, about ${formatBytes(s.bytes / s.uploads)} per file.`,
      ];
    case "media": {
      const known = s.images + s.videos;
      return [
        "🎉 Photos or videos?",
        `${some(s.images, "photo")} and ${some(s.videos, "video")}.` +
          (known < s.uploads
            ? `\n-# Based on ${num(known)} of your ${num(s.uploads)} uploads. The rest were gone before we started counting types.`
            : ""),
      ];
    }
    case "days":
      return [
        "🏙️ The days you lit up",
        `You were around on ${some(s.activeDays, "day")}, with a best streak of **${num(s.longestStreak)}**. The brighter the light, the busier the day.`,
      ];
    case "months": {
      const best = Math.max(...s.months);
      const day = s.busiestDay;
      return [
        "📈 Your biggest month",
        `**${monthName(s.months.indexOf(best))}** took it with ${some(best, "upload")}.` +
          (day
            ? ` Your busiest day was **${shortDate(day.date)}** with **${num(day.uploads)}**`
            : "") +
          (s.busiestWeekday === null
            ? "."
            : `, and your favourite weekday was **${WEEKDAYS[s.busiestWeekday]}**.`),
      ];
    }
    case "commands":
      return [
        "🚀 Your launch codes",
        `${some(s.commands, "command")} in total. Your favourites: ` +
          s.topCommands
            .map(([name, n]) => `\`/${name}\` (${num(n)})`)
            .join(", ") +
          ".",
      ];
    case "persona": {
      const persona = personaOf(s);
      return [`🪩 You are ${persona.name}`, persona.blurb];
    }
    case "finale":
      return [
        `🍾 Happy New Year ${s.year + 1}!`,
        (s.uploads > 0
          ? `${some(s.uploads, "upload")}, **${formatBytes(s.bytes)}**, `
          : `${some(s.commands, "command")}, `) +
          `${some(s.activeDays, "active day")}. Thanks for spending ${s.year} with us. ` +
          "Press **Share** to show it off.",
      ];
  }
}

function author(user: DiscordUser): Pick<Embed, "author"> {
  const name = user.global_name || user.username;
  if (!name) return {};
  return {
    author: {
      name,
      ...(user.avatar
        ? {
            icon_url: `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64`,
          }
        : {}),
    },
  };
}

function button(
  style: number,
  label: string,
  emoji: string | null,
  custom_id: string,
  disabled = false,
) {
  return {
    type: 2,
    style,
    label,
    custom_id,
    disabled,
    ...(emoji ? { emoji: { name: emoji } } : {}),
  };
}

/** One card with its navigation. `page` is clamped, so an old button cannot overshoot. */
export function buildCard(
  config: Config,
  id: string,
  snapshot: Snapshot,
  requested: number,
  user: DiscordUser,
): { embeds: Embed[]; components: unknown[] } {
  const { stats } = snapshot;
  const slides = slidesFor(stats);
  const last = slides.length - 1;
  const page = Math.min(Math.max(0, Math.trunc(requested) || 0), last);
  const slide = slides[page]!;
  const [title, description] = caption(slide, stats);
  const partial =
    stats.since > 0 && (page === 0 || page === last)
      ? `\n-# We started counting on ${shortDate(utcDay(stats.since))} ${stats.year}, so anything before that may be missing.`
      : "";

  return {
    embeds: [
      {
        ...brandedEmbed({
          ...author(user),
          title,
          description: description + partial,
          image: { url: cardUrl(config, id, slide) },
        }),
        color: GOLD,
      },
    ],
    components: [
      {
        type: 1,
        components: [
          button(2, "Back", "◀️", `wrapped:go:${id}:${page - 1}`, page === 0),
          button(
            2,
            `${page + 1} / ${slides.length}`,
            null,
            "wrapped:page",
            true,
          ),
          page === last
            ? button(1, "Replay", "🔁", `wrapped:go:${id}:0`)
            : button(1, "Next", "▶️", `wrapped:go:${id}:${page + 1}`),
          button(3, "Share", "📣", `wrapped:share:${id}:${page}`),
        ],
      },
    ],
  };
}

/** The public version: one card, no paging, and a way in for everyone else. */
export function buildShared(
  config: Config,
  id: string,
  snapshot: Snapshot,
  requested: number,
) {
  const { stats, userId } = snapshot;
  const slides = slidesFor(stats);
  const slide = slides[Math.trunc(requested) || 0] ?? slides[0]!;
  return {
    embeds: [
      {
        ...brandedEmbed({
          title: `🎆 ${stats.year} Wrapped`,
          description: `<@${userId}> shared a card from their year.`,
          image: { url: cardUrl(config, id, slide) },
        }),
        color: GOLD,
      },
    ],
    components: [
      {
        type: 1,
        components: [button(1, "Open mine", "🎁", OPEN_BUTTON_ID)],
      },
    ],
    allowed_mentions: { parse: [] },
  };
}

export function closedEmbed(now: number): Embed {
  const { year, opensAt } = nextSeason(now);
  const at = Math.floor(opensAt / 1000);
  return brandedEmbed({
    title: "🎁 Wrapped is still wrapped",
    description: `Your ${year} Wrapped opens on <t:${at}:D> (<t:${at}:R>) and stays up until 5 January. Keep uploading until then!`,
  });
}

export function emptyEmbed({ year }: Season): Embed {
  return brandedEmbed({
    title: `🎁 No ${year} Wrapped yet`,
    description:
      `There is nothing from ${year} to look back on. ` +
      "Run `/upload` to start the next one off well.",
  });
}

/**
 * Put the "it's here" alert on top of a command's own reply. The text names the
 * command too, because editing a message later can drop the button.
 */
export function withAlert<T extends { data: Record<string, unknown> }>(
  reply: T,
  { year }: Season,
): T {
  const { content, components } = reply.data as {
    content?: string;
    components?: unknown[];
  };
  const alert = `🎆 **Your ${year} Wrapped is here!** Run \`/wrapped\` to see your year in uploads.`;
  return {
    ...reply,
    data: {
      ...reply.data,
      content: content ? `${alert}\n\n${content}` : alert,
      components: [
        ...(components ?? []),
        {
          type: 1,
          components: [
            button(3, `Open my ${year} Wrapped`, "🎁", OPEN_BUTTON_ID),
          ],
        },
      ],
    },
  };
}
