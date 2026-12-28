import { afterEach, describe, expect, it } from "vitest";
import { COMMANDS, publishCommands } from "../src/discord/register.js";
import { makeHarness, type Harness } from "./helpers.js";

let h: Harness;
afterEach(() => h?.cleanup());

const isGuild = (url: string) => url.includes("/guilds/");
const refuse = () => new Response("busy", { status: 503 });

describe("publishCommands", () => {
  it("publishes everything in one go when Discord is up", async () => {
    h = await makeHarness({ adminGuildId: "g1" });
    expect(await publishCommands(h.deps.config, h.deps.fetch, [])).toBe(true);
    expect(h.calls.map((c) => isGuild(c.url))).toEqual([false, true]);
    expect(h.calls[0]!.body).toHaveLength(COMMANDS.length);
  });

  it("retries only what failed", async () => {
    h = await makeHarness({ adminGuildId: "g1" });
    let refusals = 2;
    h.respond.push((url) =>
      !isGuild(url) && refusals-- > 0 ? refuse() : undefined,
    );
    expect(await publishCommands(h.deps.config, h.deps.fetch, [1, 1, 1])).toBe(
      true,
    );
    expect(h.calls.filter((c) => !isGuild(c.url))).toHaveLength(3);
    expect(h.calls.filter((c) => isGuild(c.url))).toHaveLength(1);
  });

  it("gives up after the last delay", async () => {
    h = await makeHarness();
    h.respond.push(refuse);
    expect(await publishCommands(h.deps.config, h.deps.fetch, [1, 1])).toBe(
      false,
    );
    expect(h.calls).toHaveLength(3);
  });
});
