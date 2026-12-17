import { join } from "node:path";

export const PRODUCT_PROVIDER_ID = "claudex-switch-opencode-go";
export const PRODUCT_MODEL_ID = "kimi-k3";

function fail(message) {
  throw new Error(message);
}

function assert(condition, message) {
  if (!condition) fail(message);
}

export function productProfilePaths(home, profileId) {
  const root = join(home, ".claudex-switch", "opencode", "profiles", profileId);
  return {
    root,
    profile: join(root, "profile.json"),
    auth: join(root, "data", "opencode", "auth.json"),
    database: join(root, "v2-runtime", "data", "opencode", "opencode.db"),
  };
}

/**
 * The launch contract shared by the Docker runtime job and the local test
 * suite. `capture` is written by tests/fixtures/capture-opencode-v2-launch.mjs
 * from the real product launch environment.
 */
export function assertProductCapture(fixture, profileId, capture) {
  const expected = productProfilePaths(fixture.home, profileId);
  assert(capture !== null, "The claudex-switch launch did not reach the deterministic TUI capture.");
  assert(capture.database === expected.database, "The launch did not select this alias's private SQLite database.");
  assert(capture.dataHome === join(expected.root, "v2-runtime", "data"), "The launch used a non-private XDG data root.");
  assert(capture.stateHome === join(expected.root, "v2-runtime", "state"), "The launch used a non-private XDG state root.");
  assert(capture.cacheHome === join(expected.root, "v2-runtime", "cache"), "The launch used a non-private XDG cache root.");
  assert(capture.model === `${PRODUCT_PROVIDER_ID}/${PRODUCT_MODEL_ID}`, "The launch used an unexpected managed Go model.");
  assert(
    capture.providerIds.every((id) => id === PRODUCT_PROVIDER_ID || id === "opencode") &&
      capture.providerIds.includes(PRODUCT_PROVIDER_ID),
    "The launch exposed an unexpected provider inventory.",
  );
  assert(
    capture.freeProviderOverlay === null ||
      (Object.keys(capture.freeProviderOverlay).join(",") === "models" &&
        Object.values(capture.freeProviderOverlay.models).every((model) => Object.keys(model).join(",") === "limit")),
    "The launch changed more than context limits on native free models.",
  );
  assert(
    capture.contextLimits.every((limit) => limit === 400_000),
    "The launch wrote a context limit other than the 400k cap.",
  );
  assert(capture.enabledProviders.join(",") === `${PRODUCT_PROVIDER_ID},opencode`, "The launch omitted native free models or enabled unrelated providers.");
  assert(capture.modelIds.includes(PRODUCT_MODEL_ID), "The launch omitted the selected Go model from its private provider config.");
  assert(capture.args.includes("--standalone") && capture.args.includes("--auto"), "The launcher omitted the V2 standalone/auto flags.");
  assert(!capture.args.some((arg) => ["--server", "--attach", "--config", "--model"].includes(arg)), "The launcher forwarded an unsafe server/config/model override.");
}
