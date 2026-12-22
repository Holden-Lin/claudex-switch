import { describe, expect, test } from "bun:test";
import { spawn } from "child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join, resolve } from "path";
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

// Through the real command: fake CLIs + fake npm first on PATH, a local catalog server, a throw-away HOME.
describe("held CLI (production entry)", () => {
  async function world(run: (w: {
    sync: (...args: string[]) => Promise<{ code: number | null; out: string }>;
    report: () => any;
    setCodex: (version: string) => void;
    setList: (version: string | null, ids: string[]) => void;
    upgrades: () => string;
    holdsFile: string;
  }) => Promise<void>): Promise<void> {
    const home = mkdtempSync(join(tmpdir(), "cxhold-"));
    const bin = join(home, "bin");
    const state = join(home, "sync");
    const log = join(home, "upgrades.log");
    mkdirSync(bin);
    mkdirSync(join(home, ".codex"));
    const script = (name: string, body: string) => {
      writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    };
    const cli = (name: string, latest: string) => script(name,
      `case "$1" in --version) cat "${home}/${name}.version";; update) echo "${name}" >> "${log}"; echo ${latest} > "${home}/${name}.version";; esac`);
    cli("codex", "0.179.0");
    cli("claude", "2.1.355");
    cli("opencode", "2.0.32");
    writeFileSync(join(home, "claude.version"), "2.1.354");
    writeFileSync(join(home, "opencode.version"), "2.0.32");
    script("npm", 'case "$2" in @openai/codex) echo 0.179.0;; @anthropic-ai/claude-code) echo 2.1.355;; *) echo 2.0.32;; esac');
    const setCodex = (version: string) => writeFileSync(join(home, "codex.version"), `codex-cli ${version}`);
    const setList = (version: string | null, ids: string[]) => writeFileSync(join(home, ".codex", "models_cache.json"),
      JSON.stringify({ fetched_at: "2026-12-22T11:19:40Z", ...(version ? { client_version: version } : {}), models: ids.map((slug) => ({ slug })) }));
    const openai = ["gpt-6.3-astra", "gpt-6.4-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"];
    setCodex("0.177.4");
    setList("0.179.0", openai);
    const models = (ids: string[]) => ({ models: Object.fromEntries(ids.map((id) => [id, { release_date: "2026-01-01" }])) });
    const server = Bun.serve({ port: 0, fetch: () => Response.json({ openai: models(openai), anthropic: models(["claude-fable-5-2"]) }) });
    const env = {
      ...process.env, HOME: home, CLAUDEX_TEST_HOME: home, CLAUDEX_SYNC_STATE_DIR: state,
      OPENCODE_MODELS_URL: `http://127.0.0.1:${server.port}`, PATH: `${bin}:${process.env.PATH}`,
    };
    const sync = (...args: string[]) => new Promise<{ code: number | null; out: string }>((done) => {
      const child = spawn(process.execPath, [resolve(import.meta.dir, "../src/index.ts"), "sync-check", ...args], { env });
      let out = "";
      child.stdout.on("data", (d) => { out += d; });
      child.stderr.on("data", (d) => { out += d; });
      child.on("close", (code) => done({ code, out }));
    });
    try {
      await run({
        sync, setCodex, setList,
        report: () => JSON.parse(readFileSync(join(state, "latest.json"), "utf-8")),
        upgrades: () => existsSync(log) ? readFileSync(log, "utf-8") : "",
        holdsFile: join(home, ".claudex-switch", "cli-holds.json"),
      });
    } finally {
      server.stop(true);
      rmSync(home, { recursive: true, force: true });
    }
  }
  const codexOf = (report: any) => report.cli.find((c: any) => c.name === "codex");
  const astraOf = (report: any) => report.models.find((m: any) => m.alias === "astra");

  test("--apply leaves the held CLI alone, upgrades the others, health stays green; --unhold resumes", () => world(async (w) => {
    expect(await w.sync("--hold", "codex@0.177.4")).toMatchObject({ code: 0 });
    const held = await w.sync("--apply");
    expect(held.code).toBe(0);
    expect(held.out).toMatch(/codex +0\.177\.4 .*HELD: held at 0\.177\.4/);
    expect(w.upgrades()).toBe("claude\n");
    expect(w.report().escalations).toEqual([]);
    expect(await w.sync("--health")).toMatchObject({ code: 0, out: expect.stringContaining("held: codex 0.177.4") });

    expect(await w.sync("--unhold", "codex")).toMatchObject({ code: 0 });
    await w.sync("--apply");
    expect(w.upgrades()).toBe("claude\ncodex\n");
  }), 60_000);

  test("another installed version is reported and not touched", () => world(async (w) => {
    await w.sync("--hold", "codex@0.177.4");
    w.setCodex("0.178.0");
    expect((await w.sync("--apply")).code).toBe(1);
    expect(codexOf(w.report())).toMatchObject({ status: "ESCALATE", installed: "0.178.0", held: "0.177.4" });
    expect(w.upgrades()).toBe("claude\n");
    const health = await w.sync("--health");
    expect(health.code).toBe(1);
    expect(health.out).toContain("held at 0.177.4 but 0.178.0 is installed");
  }), 60_000);

  test("an alias moves only to a model listed by the held version", () => world(async (w) => {
    await w.sync("--apply", "--json");
    expect(astraOf(w.report())).toMatchObject({ status: "AUTO_BUMP", to: "gpt-6.4-astra" }); // not held: as before
    w.setCodex("0.177.4");
    await w.sync("--hold", "codex"); // no version = the installed one
    expect(JSON.parse(readFileSync(w.holdsFile, "utf-8"))).toEqual({ codex: "0.177.4" });
    for (const version of ["0.179.0", null]) {
      w.setList(version, ["gpt-6.3-astra", "gpt-6.4-astra"]);
      await w.sync("--apply");
      expect(astraOf(w.report())).toMatchObject({ status: "OK", note: expect.stringContaining("gpt-6.4-astra") });
      expect(astraOf(w.report()).to).toBeUndefined();
    }
    w.setList("0.177.4", ["gpt-6.3-astra"]);
    await w.sync("--apply");
    expect(astraOf(w.report()).status).toBe("OK");
    w.setList("0.177.4", ["gpt-6.3-astra", "gpt-6.4-astra"]);
    await w.sync("--apply");
    expect(astraOf(w.report())).toMatchObject({ status: "AUTO_BUMP", to: "gpt-6.4-astra" });
  }), 60_000);

  test("a broken hold file upgrades nothing, moves no codex alias and is reported", () => world(async (w) => {
    mkdirSync(join(w.holdsFile, ".."), { recursive: true });
    for (const text of ["{", '{"codxe":"0.177.4"}', '{"codex":"latest"}', "[]"]) {
      writeFileSync(w.holdsFile, text);
      expect((await w.sync("--apply")).code).toBe(1);
      expect(w.upgrades()).toBe("");
      expect(codexOf(w.report()).status).toBe("DEFERRED");
      expect(astraOf(w.report()).status).toBe("OK");
      expect(w.report().escalations[0]).toContain("cli-holds.json is invalid");
      expect((await w.sync("--hold", "codex")).code).toBe(1);
      expect(readFileSync(w.holdsFile, "utf-8")).toBe(text);
    }
  }), 60_000);

  test("--hold refuses an unknown CLI or a non-version and writes nothing", () => world(async (w) => {
    for (const args of [["--hold", "codxe@0.177.4"], ["--hold", "codex@latest"], ["--hold"], ["--unhold", "codex@0.177.4"]]) {
      expect((await w.sync(...args)).code).toBe(1);
    }
    expect(existsSync(w.holdsFile)).toBe(false);
  }), 60_000);
});
