import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { saveAliases } from "../src/alias/store";
import { refresh } from "../src/commands/refresh";
import * as browser from "../src/lib/browser";
import { cliProxyAPIProfileDir } from "../src/lib/paths";
import { getProfileData, saveLocalCLIProxyAPIProfile } from "../src/providers/claude/profiles";
import { initializeManagedCLIProxyAPI } from "../src/providers/cliproxyapi/managed";
import { prepareNativeCursor } from "../src/providers/cliproxyapi/native-cursor";
import { readSubscriptionAuth } from "../src/providers/subscription-plugins";
import { buildSnapshot } from "../src/webconfig/snapshot";
import type { LocalCLIProxyAPIProfileData } from "../src/types";
import { resetTestHome } from "./helpers";

const realFetch = globalThis.fetch;
const tty = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
let profile: LocalCLIProxyAPIProfileData;
let email: string;
let open: ReturnType<typeof spyOn>;
let log: ReturnType<typeof spyOn>;
const fingerprint = (account: string) => createHash("sha256").update(`cursor\n${account}`).digest("hex");
const authFile = () => join(cliProxyAPIProfileDir(profile.profileId), "plugin-auth.json");

beforeEach(async () => {
  await resetTestHome();
  email = "cursor-one@example.com";
  open = spyOn(browser, "openExternalUrl").mockReturnValue(true);
  log = spyOn(console, "log").mockImplementation(() => {});
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes("/auth/poll?")) return Response.json({ accessToken: "new-cursor-token", refreshToken: "refresh" });
    if (url.endsWith("/GetMe")) return Response.json({ email });
    if (url.endsWith("/GetPlanInfo")) return Response.json({ planInfo: { planName: "Pro" } });
    throw new Error(`Unexpected request ${url}`);
  }) as typeof fetch;
  profile = { type: "local-cliproxyapi", upstream: "cursor", profileId: randomUUID(), binaryPath: "cliproxyapi", defaultModel: "auto" };
  await initializeManagedCLIProxyAPI(profile.profileId, { upstream: "cursor" });
  await saveLocalCLIProxyAPIProfile("cursor-profile", profile);
  await saveAliases({ version: 1, aliases: [{ alias: "cursor-a", target: { provider: "claude", profileName: "cursor-profile" }, createdAt: 1 }] });
});

afterEach(async () => {
  globalThis.fetch = realFetch;
  if (tty) Object.defineProperty(process.stdin, "isTTY", tty);
  else delete (process.stdin as { isTTY?: boolean }).isTTY;
  open.mockRestore();
  log.mockRestore();
  await resetTestHome();
});

async function saveLogin(auth: Record<string, unknown>) {
  await writeFile(authFile(), JSON.stringify({ version: 1, upstream: "cursor", auth: { type: "oauth", ...auth } }));
  profile.authIdentity = fingerprint(email);
  await saveLocalCLIProxyAPIProfile("cursor-profile", profile);
}

test("first native run saves an independent browser login that appears in account management and is reused", async () => {
  const env = await prepareNativeCursor("cursor-a", "cursor-profile", profile);
  expect(env.CURSOR_AUTH_TOKEN).toBe("new-cursor-token");
  expect(env.AGENT_CLI_CREDENTIAL_STORE).toBe("memory");
  expect(open).toHaveBeenCalledTimes(1);
  expect(open.mock.calls[0]![0]).toContain("loginDeepControl");
  expect(await readSubscriptionAuth(cliProxyAPIProfileDir(profile.profileId), "cursor")).toMatchObject({
    access: "new-cursor-token", accountId: email, plan: "Pro",
  });
  const saved = await getProfileData("cursor-profile") as LocalCLIProxyAPIProfileData;
  expect(saved.authIdentity).toBe(fingerprint(email));
  expect((await buildSnapshot()).claude[0]!.email).toBe(email);
  await prepareNativeCursor("cursor-a", "cursor-profile", saved);
  expect(open).toHaveBeenCalledTimes(1);
});

test.each([
  { access: "", refresh: "cursor-agent" },
  { access: "expired", expires: 1 },
  { access: `header.${Buffer.from(JSON.stringify({ exp: 1 })).toString("base64url")}.signature` },
])("native run replaces a global reference or expired credential through browser login (%j)", async (old) => {
  await saveLogin({ ...old, accountId: email });
  const env = await prepareNativeCursor("cursor-a", "cursor-profile", profile);
  expect(env.CURSOR_AUTH_TOKEN).toBe("new-cursor-token");
  expect(open).toHaveBeenCalledTimes(1);
});

test("refresh renews the same saved account used by native and proxy runs", async () => {
  await saveLogin({ access: "old-token", accountId: email });
  await refresh("cursor-a");
  expect(open).toHaveBeenCalledTimes(1);
  expect((await readSubscriptionAuth(cliProxyAPIProfileDir(profile.profileId), "cursor"))?.access).toBe("new-cursor-token");
  expect((await prepareNativeCursor("cursor-a", "cursor-profile", profile)).CURSOR_AUTH_TOKEN).toBe("new-cursor-token");
  expect(open).toHaveBeenCalledTimes(1);
});

test("refresh for another account leaves the saved credential and identity intact", async () => {
  await saveLogin({ access: "old-token", accountId: email });
  const previous = await readFile(authFile(), "utf8");
  email = "other@example.com";
  await expect(prepareNativeCursor("cursor-a", "cursor-profile", profile, true)).rejects.toThrow("different account");
  expect(await readFile(authFile(), "utf8")).toBe(previous);
  expect((await getProfileData("cursor-profile") as LocalCLIProxyAPIProfileData).authIdentity).toBe(fingerprint("cursor-one@example.com"));
});

test("cancelled browser login leaves the previous saved credential intact", async () => {
  await saveLogin({ access: "old-token", accountId: email });
  const previous = await readFile(authFile(), "utf8");
  globalThis.fetch = (async () => new Response("denied", { status: 403 })) as typeof fetch;
  await expect(prepareNativeCursor("cursor-a", "cursor-profile", profile, true)).rejects.toThrow("403");
  expect(await readFile(authFile(), "utf8")).toBe(previous);
});
