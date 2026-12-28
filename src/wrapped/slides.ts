import { formatBytes } from "../discord/embeds.js";
import type { WrappedStats } from "./stats.js";

export const SLIDES = [
  "intro",
  "uploads",
  "data",
  "media",
  "days",
  "months",
  "commands",
  "persona",
  "finale",
] as const;
export type Slide = (typeof SLIDES)[number];

export function isSlide(value: string): value is Slide {
  return (SLIDES as readonly string[]).includes(value);
}

/** Cards this user has numbers for, in order. Nobody is shown a big zero. */
export function slidesFor(stats: WrappedStats): Slide[] {
  return SLIDES.filter((slide) => {
    if (slide === "uploads" || slide === "data" || slide === "months")
      return stats.uploads > 0;
    if (slide === "media") return stats.images + stats.videos > 0;
    if (slide === "commands") return stats.commands > 0;
    return true;
  });
}

export interface Persona {
  name: string;
  blurb: string;
  /** The number that earned it, short enough for the card. */
  proof: string;
}

/** The first description that fits, most distinctive first. */
export function personaOf(stats: WrappedStats): Persona {
  const known = stats.images + stats.videos;
  const busiest = stats.busiestDay?.uploads ?? 0;
  if (stats.uploads === 0)
    return {
      name: "The Window Shopper",
      proof: "0 uploads",
      blurb: "You looked around, you took notes, you uploaded nothing. Iconic.",
    };
  if (
    stats.uploaders >= 10 &&
    stats.rank > 0 &&
    stats.rank <= stats.uploaders / 20
  )
    return {
      name: "The Legend",
      proof: `#${stats.rank.toLocaleString("en-US")} of ${stats.uploaders.toLocaleString("en-US")}`,
      blurb: `Only the top 5% of uploaders get this one. You finished #${stats.rank}.`,
    };
  if (stats.longestStreak >= 7)
    return {
      name: "The Unstoppable",
      proof: `${stats.longestStreak} days running`,
      blurb: `${stats.longestStreak} days in a row. The bot started setting a place for you at dinner.`,
    };
  if (known >= 3 && stats.videos / known >= 0.5)
    return {
      name: "The Director",
      proof: `${Math.round((stats.videos / known) * 100)}% video`,
      blurb: "Why send a picture when you can send the whole scene?",
    };
  if (stats.bytes / stats.uploads >= 50 * 1024 * 1024)
    return {
      name: "The Heavy Lifter",
      proof: `${formatBytes(stats.bytes / stats.uploads)} a file`,
      blurb: "Few files, all of them enormous. The disk felt every one.",
    };
  if (stats.uploads >= 5 && busiest / stats.uploads >= 0.4)
    return {
      name: "The Firework",
      proof: `${busiest} in one day`,
      blurb: "Quiet for weeks, then everything at once. Everyone looked up.",
    };
  if (stats.uploads >= 5 && stats.weekendShare >= 0.5)
    return {
      name: "The Weekend Hero",
      proof: `${Math.round(stats.weekendShare * 100)}% on weekends`,
      blurb: "Monday to Friday is only the warm-up. You upload when it counts.",
    };
  if (stats.uploads >= 50)
    return {
      name: "The Archivist",
      proof: `${stats.uploads.toLocaleString("en-US")} uploads`,
      blurb: "If it happened this year, you have a file of it somewhere.",
    };
  return {
    name: "The Curator",
    proof: `${stats.uploads} ${stats.uploads === 1 ? "upload" : "uploads"}`,
    blurb: "Not many uploads, but every one of them picked with care.",
  };
}
