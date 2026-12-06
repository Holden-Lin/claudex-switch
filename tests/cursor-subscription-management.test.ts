import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { addAlias, loadAliases } from "../src/alias/store";
import { list } from "../src/commands/list";
import { cliProxyAPIProfileDir } from "../src/lib/paths";
import { createAccount } from "../src/webconfig/create";
import { buildSnapshot, deleteAccount, renameAccountAlias } from "../src/webconfig/snapshot";
import { startWebConfigServer } from "../src/webconfig/server";
import { saveLocalCLIProxyAPIProfile } from "../src/providers/claude/profiles";
import { initializeManagedCLIProxyAPI } from "../src/providers/cliproxyapi/managed";
import { fetchSubscriptionUsage } from "../src/providers/subscription-plugins";
import { resetTestHome } from "./helpers";

const originalFetch = globalThis.fetch;
let log: ReturnType<typeof spyOn>;
const output = () => log.mock.calls.flat().join("\n");
const clear = () => log.mockClear();

beforeEach(async () => {
  await resetTestHome();
  log = spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  log.mockRestore();
});

async function signedCursor(alias: string) {
  const profileId = randomUUID();
  const profileName = `cliproxy-${profileId}`;
  await initializeManagedCLIProxyAPI(profileId, {
    upstream: "cursor", upstreamModels: ["auto"],
    models: { fableModel: "auto", opusModel: "auto", sonnetModel: "auto", haikuModel: "auto" },
  });
  await saveLocalCLIProxyAPIProfile(profileName, {
    type: "local-cliproxyapi", upstream: "cursor", profileId,
    binaryPath: "cliproxyapi", defaultModel: "auto",
  });
  await addAlias(alias, { provider: "claude", profileName });
  await writeFile(join(cliProxyAPIProfileDir(profileId), "plugin-auth.json"), JSON.stringify({
    version: 1, upstream: "cursor", auth: {
      type: "oauth", access: `fixture-${alias}`, accountId: `${alias}@example.com`, plan: "Pro",
    },
  }));
  return profileId;
}

describe("Cursor subscription management", () => {
  test("no accounts keeps Cursor section hidden and JSON empty", async () => {
    await list({ cached: true, background: true, spawnRefresh: () => {} });
    expect(output()).toContain("No accounts yet");
    expect(output()).not.toContain("── Cursor ──");
    clear();
    await list({ json: true, usage: false });
    expect(JSON.parse(output()).accounts).toEqual([]);
  });

  test.each([1, 2])("lists %i Cursor aliases with subscription identity in human, JSON and cached views", async (count) => {
    for (let n = 1; n <= count; n++) await signedCursor(`cursor${n}`);
    globalThis.fetch = (() => { throw new Error("Offline list must not fetch"); }) as typeof fetch;
    for (const options of [{ usage: false }, { cached: true, background: true, spawnRefresh: () => {} }]) {
      clear();
      await list(options);
      expect(output()).toContain("── Cursor ──");
      expect(output()).toContain("subscription");
      expect(output()).toContain("无用量数据");
      for (let n = 1; n <= count; n++) expect(output()).toContain(`cursor${n}@example.com`);
      expect(output()).toContain("auto");
      expect(output()).toContain("Pro");
    }
    clear();
    await list({ json: true, usage: false });
    const accounts = JSON.parse(output()).accounts;
    expect(accounts).toHaveLength(count);
    expect(accounts.every((account: any) => account.section === "Cursor" && account.authMode === "subscription"
      && account.usage === null && account.plan === "pro" && account.defaultModel === "auto")).toBe(true);
  });

  test("real Cursor plugin usage flows through list and cache; unavailable usage keeps last valid quota", async () => {
    await signedCursor("cursor");
    const calls: string[] = [];
    globalThis.fetch = (async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith("GetCurrentPeriodUsage")) return Response.json({
        planUsage: { autoPercentUsed: 25, apiPercentUsed: 50, totalPercentUsed: 40 },
        billingCycleEnd: String(Date.UTC(2027, 0, 1)),
      });
      if (url.endsWith("GetPlanInfo")) return Response.json({ planInfo: { planName: "Pro" } });
      return Response.json({});
    }) as typeof fetch;
    await list();
    expect(calls.some((url) => url.endsWith("GetCurrentPeriodUsage"))).toBe(true);
    expect(output()).toContain("Cursor Models 75%");
    expect(output()).toContain("Other Models 50%");
    expect(output()).toContain("Pro");
    clear();
    await list({ json: true });
    expect(JSON.parse(output()).accounts[0].usage.windows).toContainEqual({
      name: "Cursor Models", usedPercent: 25, resetsAt: Date.UTC(2027, 0, 1),
    });
    globalThis.fetch = (async () => { throw new Error("upstream unavailable"); }) as typeof fetch;
    clear();
    await list({ json: true });
    expect(JSON.parse(output()).accounts[0]).toMatchObject({ usage: null, usageNote: "无用量数据" });
    clear();
    await list();
    expect(output()).toContain("Cursor Models 75%");
    expect(output()).toContain("Pro");
  });

  test("Cursor usage rejects invalid windows without inventing quota", async () => {
    const result = await fetchSubscriptionUsage(cliProxyAPIProfileDir(randomUUID()), "cursor", {
      pluginFactory: async () => ({ auth: {
        provider: "cursor", methods: [], loader: async () => ({}),
        usage: async () => ({ windows: [{ name: "Total", used: 101 }, { name: "bad\nname", used: 10 }] }),
      } }),
    });
    expect(result.usage).toBeNull();
  });

  test("Cursor usage omits monetary asides instead of calling unlimited spend 100 percent remaining", async () => {
    const result = await fetchSubscriptionUsage(cliProxyAPIProfileDir(randomUUID()), "cursor", {
      pluginFactory: async () => ({ auth: {
        provider: "cursor", methods: [], loader: async () => ({}),
        usage: async () => ({ windows: [
          { name: "On-demand", used: 0, aside: true, display: "$5" },
          { name: "Total", used: 20, aside: true },
        ] }),
      } }),
    });
    expect(result.usage?.windows).toEqual([{ name: "Total", usedPercent: 20, resetsAt: null }]);
  });

  test("webconfig API creates two unsigned Cursor profiles and supports rename and remove", async () => {
    const server = await startWebConfigServer();
    try {
      const token = new URL(server.url).searchParams.get("t")!;
      for (const alias of ["cursor", "cursor2"]) {
        const response = await fetch(`http://127.0.0.1:${server.port}/api/accounts/create`, {
          method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body: JSON.stringify({ provider: "claude", alias, fields: { upstream: "cursor" } }),
        });
        expect(await response.json()).toMatchObject({ ok: true });
      }
      const snapshot = await buildSnapshot();
      expect(snapshot.claude.map((account) => account.label)).toEqual(["Cursor", "Cursor"]);
      expect(snapshot.claude.map((account) => account.isActive)).toEqual([false, false]);
      expect(snapshot.claude[0].profileName).not.toBe(snapshot.claude[1].profileName);
      clear();
      await list({ json: true, usage: false });
      expect(JSON.parse(output()).accounts.map((account: any) => account.status)).toEqual(["login-required", "login-required"]);
      await renameAccountAlias("cursor2", "second");
      await deleteAccount("cursor");
      expect((await buildSnapshot()).claude.map((account) => account.alias)).toEqual(["second"]);
    } finally {
      await server.close();
    }
  });

  test("duplicate Cursor creation keeps the first profile and alias", async () => {
    await createAccount({ provider: "claude", alias: "cursor", fields: { upstream: "cursor" } });
    const before = await loadAliases();
    await expect(createAccount({ provider: "claude", alias: "cursor", fields: { upstream: "cursor" } })).rejects.toThrow();
    expect(await loadAliases()).toEqual(before);
  });
});
