import { spawnSync } from "child_process";
import { existsSync, mkdirSync, readFileSync, realpathSync } from "fs";
import { homedir } from "os";
import { writeTextAtomicSync } from "../lib/fs";
import { dirname, join } from "path";
import { CLI_HOLDS_FILE } from "../lib/paths";
import { CLAUDE_LATEST_FABLE, CODEX_NAMED_ALIASES } from "../lib/model-shorthand";
import {
  checkAliases,
  escalations,
  holdModelBumps,
  newFamilies,
  planCli,
  renderReport,
  type AliasPin,
  type CliStatus,
  type SyncReport,
} from "../lib/sync-check";

// Agent CLIs claudex-switch launches. "self" updaters install into a new versioned directory, so a running
// session keeps its binary; "in-place" replaces files under a running process and waits until none runs.
const CLIS = [
  { name: "claude", pkg: "@anthropic-ai/claude-code", updater: "self" as const, update: ["claude", "update"] },
  { name: "codex", pkg: "@openai/codex", updater: "self" as const, update: ["codex", "update"] },
  { name: "opencode", pkg: "@opencode/cli", updater: "in-place" as const, update: ["bun", "add", "-g", "@opencode/cli@{latest}"] },
];

const MAX_AGE_HOURS = 48;

function run(command: string, args: string[], timeout = 60_000): { ok: boolean; out: string } {
  const result = spawnSync(command, args, { encoding: "utf-8", timeout, killSignal: "SIGTERM" });
  return { ok: result.status === 0 && !result.error, out: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() };
}

function firstVersion(text: string): string | null {
  return text.match(/\d+\.\d+\.\d+/)?.[0] ?? null;
}

function runningUsers(binary: string): number {
  const which = run("which", [binary], 5_000);
  if (!which.ok) return 0;
  let root: string;
  try { root = dirname(realpathSync(which.out.split("\n")[0])); } catch { return 0; }
  const ps = run("ps", ["-axo", "pid=,command="], 10_000);
  return ps.out.split("\n").filter((line) => line.includes(root) && !line.includes("sync-check")).length;
}

const HOLD_VERSION = /^\d+\.\d+\.\d+$/;

/** Missing file = no holds. Anything unreadable or misspelt is an error: guessing could upgrade a held CLI. */
export function readHolds(): { holds: Record<string, string>; error?: string } {
  const path = CLI_HOLDS_FILE();
  let text: string;
  try {
    text = readFileSync(path, "utf-8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { holds: {} };
    return { holds: {}, error: `${path} is unreadable` };
  }
  try {
    const data = JSON.parse(text) as unknown;
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("not an object");
    for (const [name, version] of Object.entries(data)) {
      if (!CLIS.some((c) => c.name === name)) throw new Error(`unknown CLI "${name}"`);
      if (typeof version !== "string" || !HOLD_VERSION.test(version)) throw new Error(`${name} needs a version like 1.2.3`);
    }
    return { holds: data as Record<string, string> };
  } catch (error) {
    return { holds: {}, error: `${path} is invalid (${(error as Error).message})` };
  }
}

function changeHold(flag: "--hold" | "--unhold", value: string | undefined): void {
  const [name, wanted, ...extra] = (value ?? "").split("@");
  if (!CLIS.some((c) => c.name === name) || extra.length || (flag === "--unhold" && wanted !== undefined)) {
    throw new Error(`Usage: claudex-switch sync-check --hold <cli>[@<version>] | --unhold <cli>  (cli: ${CLIS.map((c) => c.name).join(", ")})`);
  }
  const { holds, error } = readHolds();
  if (error) throw new Error(`${error}; fix or delete the file, then retry.`);
  if (flag === "--unhold") {
    if (!holds[name]) {
      console.log(`${name} is not held.`);
      return;
    }
    delete holds[name];
  } else {
    const installed = firstVersion(run(name, ["--version"], 15_000).out);
    const version = wanted ?? installed;
    if (!version || !HOLD_VERSION.test(version)) throw new Error(`${name} needs a version like 1.2.3: claudex-switch sync-check --hold ${name}@<version>`);
    holds[name] = version;
    if (installed !== version) console.log(`Note: ${name} ${installed ?? "?"} is installed. --hold does not install ${version}; until you do, sync-check reports the mismatch.`);
  }
  mkdirSync(dirname(CLI_HOLDS_FILE()), { recursive: true });
  writeTextAtomicSync(CLI_HOLDS_FILE(), JSON.stringify(holds, null, 2) + "\n");
  console.log(flag === "--hold"
    ? `${name} held at ${holds[name]}: sync-check will not upgrade it. Resume: claudex-switch sync-check --unhold ${name}`
    : `${name} released: the next sync-check --apply upgrades it again.`);
}

export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDEX_SYNC_STATE_DIR || join(homedir(), ".local", "state", "claudex-switch", "sync");
}

async function fetchCatalog(env: NodeJS.ProcessEnv): Promise<{ openai: Set<string>; anthropic: Set<string>; released: Map<string, string> } | null> {
  try {
    const base = (env.OPENCODE_MODELS_URL || "https://models.opencode.ai").replace(/\/$/, "");
    const response = await fetch(`${base}/api.json`, { signal: AbortSignal.timeout(15_000), redirect: "error" });
    if (!response.ok) return null;
    const data = (await response.json()) as Record<string, { models?: Record<string, { release_date?: string }> }>;
    const released = new Map<string, string>();
    const ids = (provider: string) => {
      const models = data[provider]?.models ?? {};
      for (const [id, meta] of Object.entries(models)) released.set(id, meta?.release_date ?? "");
      return new Set(Object.keys(models));
    };
    const openai = ids("openai");
    const anthropic = ids("anthropic");
    return openai.size && anthropic.size ? { openai, anthropic, released } : null;
  } catch {
    return null;
  }
}

function codexModelList(): { ids: Set<string>; fetched: string; version: string | null } | null {
  try {
    const data = JSON.parse(readFileSync(join(homedir(), ".codex", "models_cache.json"), "utf-8"));
    const models: Array<{ slug?: string; id?: string }> = Array.isArray(data) ? data : data.models ?? [];
    const ids = new Set(models.map((m) => m.slug ?? m.id ?? "").filter(Boolean));
    return ids.size ? { ids, fetched: String(data.fetched_at ?? "?"), version: firstVersion(String(data.client_version ?? "")) } : null;
  } catch {
    return null;
  }
}

export async function buildReport(apply: boolean, env: NodeJS.ProcessEnv = process.env): Promise<SyncReport> {
  const now = new Date();
  const sourceErrors: string[] = [];
  const sources: Record<string, string> = {};

  const { holds, error: holdsError } = readHolds();
  if (holdsError) sourceErrors.push(`${holdsError}; no CLI upgraded and no codex alias moved until it is fixed or deleted`);

  const cli: CliStatus[] = [];
  for (const spec of CLIS) {
    const installed = firstVersion(run(spec.name, ["--version"], 15_000).out);
    const latest = firstVersion(run("npm", ["view", spec.pkg, "version"], 60_000).out);
    let status = planCli({ name: spec.name, installed, latest, running: runningUsers(spec.name), updater: spec.updater, ...(holds[spec.name] ? { held: holds[spec.name] } : {}) });
    if (holdsError && status.status === "UPGRADE") status = { ...status, status: "DEFERRED", note: "hold file invalid; not upgraded" };
    if (apply && status.status === "UPGRADE") {
      const [command, ...args] = spec.update.map((part) => part.replace("{latest}", latest ?? "latest"));
      const result = run(command, args, 600_000);
      const after = firstVersion(run(spec.name, ["--version"], 15_000).out);
      status = result.ok
        ? { ...status, status: "OK", note: `upgraded ${installed} → ${after ?? "?"}` }
        : { ...status, status: "ESCALATE", note: `updater failed: ${result.out.split("\n").slice(-1)[0]?.slice(0, 160)}` };
    }
    cli.push(status);
  }

  const catalog = await fetchCatalog(env);
  const codexList = codexModelList();
  sources.catalog = catalog ? `models.opencode.ai ${now.toISOString().slice(0, 16)}Z` : "UNREACHABLE";
  sources.codex_models = codexList ? `models_cache ${codexList.fetched.slice(0, 16)}` : "UNREADABLE";
  if (!catalog) sourceErrors.push("public model catalog unreachable; model aliases not checked");

  const codexPins: AliasPin[] = Object.entries(CODEX_NAMED_ALIASES).map(([alias, target]) => ({ provider: "codex", alias, target }));
  const claudePins: AliasPin[] = [{ provider: "claude", alias: "fable", target: CLAUDE_LATEST_FABLE }];
  const codexFindings = catalog ? checkAliases(codexPins, catalog.openai, codexList?.ids ?? null) : [];
  const codexHold = holdsError ? "an unreadable version" : holds.codex;
  const models = catalog
    ? [...(codexHold ? holdModelBumps(codexFindings, codexHold, codexList?.version ?? null) : codexFindings), ...checkAliases(claudePins, catalog.anthropic, null)]
    : [];
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
  const families = catalog
    ? [
        ...newFamilies("codex", catalog.openai, Object.keys(CODEX_NAMED_ALIASES), since, catalog.released),
        // Claude Code itself accepts any claude-<family>-<n>; only an unknown family name is news.
        ...newFamilies("claude", catalog.anthropic, ["opus", "sonnet", "haiku", "fable"], since, catalog.released),
      ]
    : [];

  return { at: now.toISOString().slice(0, 16) + "Z", sources, cli, models, newFamilies: families, escalations: escalations(cli, models, families, sourceErrors) };
}

export function writeReport(report: SyncReport, env: NodeJS.ProcessEnv = process.env): string {
  const dir = stateDir(env);
  mkdirSync(dir, { recursive: true });
  const text = JSON.stringify(report, null, 2) + "\n";
  writeTextAtomicSync(join(dir, `${report.at.slice(0, 10)}.json`), text);
  writeTextAtomicSync(join(dir, "latest.json"), text);
  return join(dir, "latest.json");
}

/** Read-only, no network: summarise latest.json for a health check. Exit 1 = needs a person. */
export function health(env: NodeJS.ProcessEnv = process.env, now = new Date()): { code: number; text: string } {
  const path = join(stateDir(env), "latest.json");
  if (!existsSync(path)) return { code: 1, text: `claudex-switch sync: no report yet (${path}); run claudex-switch sync-check --apply` };
  const report = JSON.parse(readFileSync(path, "utf-8")) as SyncReport;
  const age = (now.getTime() - Date.parse(report.at)) / 3_600_000;
  const head = `claudex-switch sync ${report.at}: ${report.escalations.length} escalation(s)`;
  if (age > MAX_AGE_HOURS) return { code: 1, text: `${head}\nreport is ${Math.round(age)}h old (> ${MAX_AGE_HOURS}h): the daily run is not running` };
  if (report.escalations.length) return { code: 1, text: [head, ...report.escalations.map((e) => `  - ${e}`), `report: ${path}`].join("\n") };
  const held = report.cli.filter((c) => c.status === "HELD").map((c) => `${c.name} ${c.held}`);
  return { code: 0, text: `${head} OK${held.length ? ` (held: ${held.join(", ")})` : ""}` };
}

export async function syncCheck(args: string[]): Promise<void> {
  const holdFlag = args.find((arg): arg is "--hold" | "--unhold" => arg === "--hold" || arg === "--unhold");
  if (holdFlag) {
    try {
      changeHold(holdFlag, args[args.indexOf(holdFlag) + 1]);
    } catch (error) {
      console.error((error as Error).message);
      process.exitCode = 1;
    }
    return;
  }
  if (args.includes("--health")) {
    const result = health();
    console.log(result.text);
    process.exitCode = result.code;
    return;
  }
  const report = await buildReport(args.includes("--apply"));
  const path = writeReport(report);
  console.log(args.includes("--json") ? JSON.stringify(report, null, 2) : `${renderReport(report)}\nreport: ${path}`);
  process.exitCode = report.escalations.length ? 1 : 0;
}
