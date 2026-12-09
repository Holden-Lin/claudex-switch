import { beforeEach, describe, expect, test } from "bun:test";
import { mkdir, readFile, readdir, stat, symlink, writeFile } from "fs/promises";
import { dirname, join } from "path";
import { addAlias, loadAliases, saveAliases } from "../src/alias/store";
import { readJson, writeJson, writeJsonSecure } from "../src/lib/fs";
import { ALIAS_REGISTRY_FILE, CODEX_REGISTRY_FILE } from "../src/lib/paths";
import { loadRegistry, saveRegistry, updateRegistry } from "../src/providers/codex/registry";
import { saveAccountAuth } from "../src/providers/codex/auth";
import { assertIsolatedHome, resetTestHome, TEST_HOME } from "./helpers";

const workers = 16;
async function children(args: string[][]): Promise<string[]> {
  const results = await Promise.all(args.map(async (args) => {
    const child = Bun.spawn([process.execPath, ...args], {
      env: { ...process.env }, stdout: "pipe", stderr: "pipe",
    });
    const [code, stdout, stderr] = await Promise.all([
      child.exited, new Response(child.stdout).text(), new Response(child.stderr).text(),
    ]);
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
    return stdout;
  }));
  return results;
}

describe("concurrent JSON stores", () => {
  beforeEach(async () => { assertIsolatedHome(TEST_HOME); await resetTestHome(); });

  test("independent processes add accounts without losing any account", async () => {
    await children(Array.from({ length: workers }, (_, i) => ["tests/fixtures/registry-writer.ts", "account", `cx${i}`]));
    const registry = JSON.parse(await readFile(CODEX_REGISTRY_FILE(), "utf8"));
    expect(registry.accounts.map((a: { account_key: string }) => a.account_key).sort())
      .toEqual(Array.from({ length: workers }, (_, i) => `cx${i}`).sort());
  }, 20_000);

  test("concurrent --run --model launches preserve every model and account identity", async () => {
    const initial = await loadRegistry();
    initial.accounts = Array.from({ length: workers }, (_, i) => ({
      account_key: `cx${i}`, alias: `cx${i}`, email: `cx${i}@example.com`,
      chatgpt_account_id: `cx${i}`, chatgpt_user_id: `cx${i}`,
      account_name: null, plan: null, auth_mode: "apikey",
      default_model: "gpt-5.4", created_at: 1, last_used_at: null,
      last_usage: null, last_usage_at: null, last_local_rollout: null,
    }));
    await saveRegistry(initial);
    await saveAliases({ version: 1, aliases: Array.from({ length: workers }, (_, i) => ({
      alias: `cx${i}`, target: { provider: "codex", accountKey: `cx${i}` }, createdAt: 1,
    })) });
    for (let i = 0; i < workers; i++) {
      await saveAccountAuth(`cx${i}`, { auth_mode: "apikey", OPENAI_API_KEY: `fake-key-${i}` });
    }
    const bin = join(TEST_HOME, "bin");
    await mkdir(bin, { recursive: true });
    await writeFile(join(bin, "codex"), '#!/bin/sh\nprintf "account=%s\\n" "$OPENAI_API_KEY"\n', { mode: 0o755 });
    const oldPath = process.env.PATH;
    process.env.PATH = `${bin}:${oldPath}`;
    try {
      const output = await children(Array.from({ length: workers }, (_, i) => [
        "src/index.ts", `cx${i}`, "--run", "--model", "gpt-5.3-codex",
      ]));
      output.forEach((text, i) => expect(text).toContain(`account=fake-key-${i}`));
    } finally { process.env.PATH = oldPath; }
    const registry = await loadRegistry();
    expect(registry.accounts).toHaveLength(workers);
    expect(registry.accounts.every((a) => a.default_model === "gpt-5.3-codex")).toBe(true);
    expect(registry.active_account_key).toBeNull();
  }, 30_000);

  test("independent alias additions preserve all aliases", async () => {
    await children(Array.from({ length: workers }, (_, i) => ["tests/fixtures/registry-writer.ts", "alias", `cx${i}`]));
    expect((await loadAliases()).aliases).toHaveLength(workers);
  }, 20_000);

  test.each(['{"accounts": []}}', '{"accounts":', '{"accounts": null}', 'null'])
  ("damaged registry fails closed and keeps its exact bytes: %s", async (bytes) => {
    const replacement = await loadRegistry();
    await mkdir(dirname(CODEX_REGISTRY_FILE()), { recursive: true });
    await writeFile(CODEX_REGISTRY_FILE(), bytes);
    await expect(loadRegistry()).rejects.toThrow(CODEX_REGISTRY_FILE());
    await expect(updateRegistry((reg) => { reg.accounts = []; })).rejects.toThrow();
    await expect(saveRegistry(replacement)).rejects.toThrow();
    expect(await readFile(CODEX_REGISTRY_FILE(), "utf8")).toBe(bytes);
  });

  test("damaged aliases are not replaced by an empty registry", async () => {
    await mkdir(dirname(ALIAS_REGISTRY_FILE()), { recursive: true });
    const bytes = '{"aliases": []}}';
    await writeFile(ALIAS_REGISTRY_FILE(), bytes);
    await expect(addAlias("cx", { provider: "codex", accountKey: "cx" })).rejects.toThrow(ALIAS_REGISTRY_FILE());
    expect(await readFile(ALIAS_REGISTRY_FILE(), "utf8")).toBe(bytes);
  });

  test("a failed transaction keeps the registry and releases its lock", async () => {
    await saveRegistry(await loadRegistry());
    const before = await readFile(CODEX_REGISTRY_FILE(), "utf8");
    await expect(updateRegistry((reg) => {
      reg.active_account_key = "uncommitted";
      throw new Error("cancelled edit");
    })).rejects.toThrow("cancelled edit");
    expect(await readFile(CODEX_REGISTRY_FILE(), "utf8")).toBe(before);
    await updateRegistry((reg) => { reg.api.usage = false; });
    expect((await loadRegistry()).api.usage).toBe(false);
  });

  test.each([writeJson, writeJsonSecure])("JSON replacement is complete for concurrent readers and writers", async (write) => {
    const file = join(TEST_HOME, "atomic.json");
    await write(file, { payload: "start" });
    let finished = false;
    const writers = Promise.all(Array.from({ length: workers }, (_, i) => write(file, { payload: "x".repeat(32_000 + i * 700) })))
      .finally(() => { finished = true; });
    while (!finished) {
      expect(typeof JSON.parse(await readFile(file, "utf8")).payload).toBe("string");
    }
    await writers;
    expect(JSON.parse(await readFile(file, "utf8")).payload.length).toBeGreaterThan(30_000);
    expect((await stat(file)).mode & 0o777).toBe(0o600);
    expect((await readdir(TEST_HOME)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  test("atomic writes keep shared symlink targets and restrictive permissions", async () => {
    const target = join(TEST_HOME, "target.json");
    const link = join(TEST_HOME, "link.json");
    await writeFile(target, '{}', { mode: 0o600 });
    await symlink(target, link);
    await writeJson(link, { shared: true });
    expect(await readJson(target, {})).toEqual({ shared: true });
    expect((await stat(target)).mode & 0o777).toBe(0o600);
  });
});
