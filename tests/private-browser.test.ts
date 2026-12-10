import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "child_process";
import { existsSync } from "fs";
import { readFile, rm } from "fs/promises";
import { join } from "path";
import {
  cleanupBrowserScript,
  cleanupOpenShimDir,
  createOpenShimDir,
  createPrivateBrowserScript,
  openExternalUrl,
} from "../src/lib/browser";
import { TEST_HOME } from "./helpers";

// The scripts exist on macOS only, and need a browser that has a private mode.
const supported = process.platform === "darwin"
  && ["Google Chrome", "Firefox", "Microsoft Edge"].some((name) => existsSync(`/Applications/${name}.app`));
const PRIVATE = /--(?:incognito|private-window|inprivate) (\S+)$/;
const log = join(TEST_HOME, "open.log");
const opened = async () => (await readFile(log, "utf-8")).trim().split("\n");

beforeEach(() => rm(log, { force: true }));
afterEach(() => rm(log, { force: true }));

// One sign-in page per login that reaches the browser through these scripts.
const PAGES = [
  "https://claude.com/cai/oauth/authorize?code=true",
  "https://auth.openai.com/oauth/authorize?state=x",
  "https://accounts.google.com/o/oauth2/v2/auth?state=x",
  "https://opencode.ai/console/device?user_code=x",
  "https://www.workbuddy.ai/login?state=x",
];

test.skipIf(!supported).each(PAGES)("%s opens in a private window whichever way the login command opens it", async (url) => {
  openExternalUrl(url, true);
  const script = createPrivateBrowserScript()!;
  spawnSync(script, [url]);
  cleanupBrowserScript(script);
  const shim = createOpenShimDir()!;
  spawnSync("open", [url], { env: { ...process.env, PATH: `${shim}:${process.env.PATH}` } });
  cleanupOpenShimDir(shim);
  expect((await opened()).map((line) => line.match(PRIVATE)?.[1])).toEqual([url, url, url]);
});

test.skipIf(!supported)("the open shim leaves everything that is not a web page alone", async () => {
  const shim = createOpenShimDir()!;
  spawnSync("open", ["-a", "TextEdit", "/tmp/a b.txt"], { env: { ...process.env, PATH: `${shim}:${process.env.PATH}` } });
  cleanupOpenShimDir(shim);
  expect(await opened()).toEqual(["-a TextEdit /tmp/a b.txt"]);
});
