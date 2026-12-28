/**
 * When Wrapped is on. Everything is derived from the clock, so each year's
 * edition opens and closes by itself: 20 December to 5 January inclusive, UTC.
 */
export interface Season {
  /** The year being looked back on. In January that is the previous one. */
  year: number;
  opensAt: number;
  /** Exclusive: the first instant of 6 January. */
  closesAt: number;
}

export function seasonOf(year: number): Season {
  return {
    year,
    opensAt: Date.UTC(year, 11, 20),
    closesAt: Date.UTC(year + 1, 0, 6),
  };
}

/** The edition open right now, or null outside the window. */
export function currentSeason(now: number): Season | null {
  const date = new Date(now);
  const year = date.getUTCFullYear() - (date.getUTCMonth() === 0 ? 1 : 0);
  const season = seasonOf(year);
  return now >= season.opensAt && now < season.closesAt ? season : null;
}

/** The next edition to open, for telling people when to come back. */
export function nextSeason(now: number): Season {
  const season = seasonOf(new Date(now).getUTCFullYear());
  return now < season.opensAt ? season : seasonOf(season.year + 1);
}
