import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "child_process";
import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join, resolve } from "path";
import { resetTestHome, TEST_HOME } from "./helpers";
import { createOpenCodeGoProfile } from "../src/providers/opencode/profiles";
import { prepareOpenCodeV2RunEnvironment } from "../src/providers/opencode/runtime";
import { assertProductCapture, PRODUCT_PROVIDER_ID } from "../scripts/opencode-v2-launch-contract.mjs";

const PROFILE_ID = "go-00000000-0000-4000-8000-000000000001";
const CAPTURE_SCRIPT = resolve(import.meta.dir, "fixtures", "capture-opencode-v2-launch.mjs");
const originalFetch = globalThis.fetch;

describe("OpenCode V2 launch contract", () => {
  let originalConfig: string | undefined;
  let originalDisableFetch: string | undefined;

  beforeEach(async () => {
    await resetTestHome();
    originalConfig = process.env.OPENCODE_CONFIG_CONTENT;
    originalDisableFetch = process.env.OPENCODE_DISABLE_MODELS_FETCH;
    delete process.env.OPENCODE_CONFIG_CONTENT;
    process.env.OPENCODE_DISABLE_MODELS_FETCH = "1";
    globalThis.fetch = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalConfig === undefined) delete process.env.OPENCODE_CONFIG_CONTENT;
    else process.env.OPENCODE_CONFIG_CONTENT = originalConfig;
    if (originalDisableFetch === undefined) delete process.env.OPENCODE_DISABLE_MODELS_FETCH;
    else process.env.OPENCODE_DISABLE_MODELS_FETCH = originalDisableFetch;
  });

  test("the product launch environment satisfies the same capture contract as the runtime CI job", async () => {
    await createOpenCodeGoProfile(PROFILE_ID, { type: "api", key: "fake-contract-key" });
    const prepared = await prepareOpenCodeV2RunEnvironment(PROFILE_ID, "opencode-go/kimi-k3", async () => ({
      auto: true,
      buffer: 500_000,
      windows: new Map([
        ["opencode/kimi-free", 1_048_576],
        ["kimi-k3", 1_048_576],
      ]),
      agentModelId: "kimi-k3",
      freeModelIds: ["opencode/kimi-free"],
    }));
    const captureDir = await mkdtemp(join(tmpdir(), "claudex-launch-contract-"));
    const captureFile = join(captureDir, "capture.json");
    try {
      const result = spawnSync("node", [CAPTURE_SCRIPT, "--standalone", "--auto"], {
        env: { ...prepared.env, CLAUDEX_TEST_CAPTURE_FILE: captureFile },
        encoding: "utf8",
      });
      expect({ status: result.status, stderr: result.stderr }).toEqual({ status: 0, stderr: "" });
      const capture = JSON.parse(await readFile(captureFile, "utf8"));
      assertProductCapture({ home: TEST_HOME }, PROFILE_ID, capture);
      expect(capture.providerIds).toEqual([PRODUCT_PROVIDER_ID, "opencode"]);
      expect(capture.contextLimits.every((limit: number) => limit === 400_000)).toBe(true);
      expect(() =>
        assertProductCapture({ home: TEST_HOME }, PROFILE_ID, {
          ...capture,
          providerIds: [PRODUCT_PROVIDER_ID, "anthropic"],
        }),
      ).toThrow("unexpected provider inventory");
    } finally {
      await prepared.release();
      await rm(captureDir, { recursive: true, force: true });
    }
  });
});
