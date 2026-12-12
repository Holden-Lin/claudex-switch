import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { health } from "../src/commands/sync-check";
import { checkAliases, escalations, newFamilies, newestByFamily, planCli } from "../src/lib/sync-check";

const catalog = new Set(["gpt-6.2-astra", "gpt-6.3-astra", "gpt-6.3-astra-healthcare", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6.2-terra", "gpt-6-luna"]);

describe("model aliases", () => {
  test("newest plain id per family ignores suffixed variants", () => {
    expect(newestByFamily("codex", catalog).get("astra")?.id).toBe("gpt-6.3-astra");
    expect(newestByFamily("claude", ["claude-fable-5-1", "claude-fable-5-2", "claude-opus-5-5"]).get("fable")?.id).toBe("claude-fable-5-2");
  });

  test("same-family newer id is bumped only when the CLI lists it", () => {
    const pins = [{ provider: "codex" as const, alias: "terra", target: "gpt-6.1-terra" }];
    expect(checkAliases(pins, catalog, new Set(["gpt-6.1-terra", "gpt-6.2-terra"]))[0]).toMatchObject({ status: "AUTO_BUMP", to: "gpt-6.2-terra" });
    expect(checkAliases(pins, catalog, new Set(["gpt-6.1-terra"]))[0].status).toBe("OK");
    expect(checkAliases(pins, catalog, null)[0].status).toBe("AUTO_BUMP");
  });

  test("a pinned id gone from every list escalates", () => {
    const pins = [{ provider: "claude" as const, alias: "fable", target: "claude-fable-5-2" }];
    expect(checkAliases(pins, new Set(["claude-fable-5-3"]), null)[0].status).toBe("ESCALATE");
  });

  test("a major version jump escalates instead of bumping", () => {
    const pins = [{ provider: "codex" as const, alias: "luna", target: "gpt-6-luna" }];
    expect(checkAliases(pins, new Set(["gpt-6-luna", "gpt-7-luna"]), null)[0]).toMatchObject({ status: "ESCALATE", to: "gpt-7-luna" });
  });

  test("a recently released family without an alias is reported", () => {
    const released = new Map([["gpt-6.3-nova", "2026-12-10"], ["gpt-5-old", "2025-01-01"]]);
    expect(newFamilies("codex", new Set(["gpt-6.3-nova", "gpt-5-old", "gpt-6.3-astra"]), ["astra"], "2026-11-12", released)).toEqual(["gpt-6.3-nova"]);
  });
});

describe("agent CLIs", () => {
  const base = { name: "opencode", installed: "2.0.32", latest: "2.5.1", running: 0, updater: "in-place" as const };
  test("in-place updater waits while the binary is in use", () => {
    expect(planCli({ ...base, running: 2 }).status).toBe("DEFERRED");
    expect(planCli(base).status).toBe("UPGRADE");
  });
  test("self updater upgrades even with running sessions; a major jump escalates", () => {
    expect(planCli({ ...base, updater: "self", running: 3 }).status).toBe("UPGRADE");
    expect(planCli({ ...base, latest: "3.0.0" }).status).toBe("ESCALATE");
    expect(planCli({ ...base, latest: "2.0.32" }).status).toBe("OK");
  });
});

describe("health", () => {
  test("exit 1 with escalations, stale report or no report; 0 when clean and fresh", () => {
    const dir = mkdtempSync(join(tmpdir(), "cxsync-"));
    const env = { CLAUDEX_SYNC_STATE_DIR: dir };
    expect(health(env).code).toBe(1);
    const now = new Date("2026-12-12T05:00:00Z");
    const report = { at: "2026-12-12T04:00Z", sources: {}, cli: [], models: [], newFamilies: [], escalations: [] as string[] };
    writeFileSync(join(dir, "latest.json"), JSON.stringify(report));
    expect(health(env, now).code).toBe(0);
    expect(health(env, new Date("2026-12-15T05:00:00Z")).code).toBe(1);
    report.escalations = escalations([], [], ["gpt-6.3-nova"], []);
    writeFileSync(join(dir, "latest.json"), JSON.stringify(report));
    const result = health(env, now);
    expect(result.code).toBe(1);
    expect(result.text).toContain("gpt-6.3-nova");
  });
});
