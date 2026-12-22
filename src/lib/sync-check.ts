// sync-check: compare what claudex-switch pins (named model aliases, agent CLI versions) with what was
// published, and sort every difference into "apply automatically" or "escalate to a person".
// Pure functions only; src/commands/sync-check.ts gathers the inputs and performs the actions.

export type Version = number[];

/** "6.3" → [6,3]; "5-2" → [5,2]; "2.1.346" → [2,1,346]. */
export function parseVersion(text: string): Version {
  return text.split(/[.-]/).map((part) => Number(part)).filter((n) => Number.isFinite(n));
}

export function compareVersions(a: Version, b: Version): number {
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

// Plain family ids only: gpt-6.3-astra yes, gpt-6.2-astra-healthcare no.
const CODEX_ID = /^gpt-(\d+(?:\.\d+)*)-([a-z]+)$/;
const CLAUDE_ID = /^claude-([a-z]+)-(\d+(?:-\d+)*)$/;

export interface FamilyId {
  family: string;
  version: Version;
  id: string;
}

export function parseModelId(provider: "codex" | "claude", id: string): FamilyId | null {
  const match = id.match(provider === "codex" ? CODEX_ID : CLAUDE_ID);
  if (!match) return null;
  return provider === "codex"
    ? { family: match[2], version: parseVersion(match[1]), id }
    : { family: match[1], version: parseVersion(match[2]), id };
}

/** Newest plain id per family. */
export function newestByFamily(provider: "codex" | "claude", ids: Iterable<string>): Map<string, FamilyId> {
  const out = new Map<string, FamilyId>();
  for (const id of ids) {
    const parsed = parseModelId(provider, id);
    if (!parsed) continue;
    const current = out.get(parsed.family);
    if (!current || compareVersions(parsed.version, current.version) > 0) out.set(parsed.family, parsed);
  }
  return out;
}

export interface AliasPin {
  provider: "codex" | "claude";
  alias: string;   // astra, sol, fable …
  target: string;  // the id the alias resolves to today
}

export interface ModelFinding {
  provider: "codex" | "claude";
  alias: string;
  target: string;
  status: "OK" | "AUTO_BUMP" | "ESCALATE";
  to?: string;
  note?: string;
}

/**
 * catalog: public catalog ids for the provider (models.opencode.ai); usable: the provider CLI's own model list
 * when it has one (codex models_cache.json), else null. A bump is automatic only when the newer same-family id is
 * in the catalog AND (when the CLI publishes a list) in that list, so we never point an alias at a model the
 * installed CLI cannot call.
 */
export function checkAliases(pins: AliasPin[], catalog: Set<string>, usable: Set<string> | null): ModelFinding[] {
  const findings: ModelFinding[] = [];
  for (const pin of pins) {
    const base = { provider: pin.provider, alias: pin.alias, target: pin.target };
    const pinned = parseModelId(pin.provider, pin.target);
    const newest = newestByFamily(pin.provider, catalog).get(pin.alias);
    if (!pinned) {
      findings.push({ ...base, status: "ESCALATE", note: "target is not a plain family id; check by hand" });
      continue;
    }
    if (!catalog.has(pin.target) && !(usable?.has(pin.target))) {
      findings.push({ ...base, status: "ESCALATE", note: "target missing from the public catalog and the CLI list (retired?)" });
      continue;
    }
    if (!newest || compareVersions(newest.version, pinned.version) <= 0) {
      const note = usable && !usable.has(pin.target) ? `the ${pin.provider} CLI model list lacks ${pin.target} (CLI too old?)` : undefined;
      findings.push({ ...base, status: "OK", ...(note ? { note } : {}) });
      continue;
    }
    if (usable && !usable.has(newest.id)) {
      findings.push({ ...base, status: "OK", note: `newer ${newest.id} published; waiting until the ${pin.provider} CLI lists it` });
      continue;
    }
    if (newest.version[0] !== pinned.version[0]) {
      findings.push({ ...base, status: "ESCALATE", to: newest.id, note: "major version change; check by hand" });
      continue;
    }
    findings.push({ ...base, status: "AUTO_BUMP", to: newest.id });
  }
  return findings;
}

/**
 * While the codex CLI is held, an alias may only move to a model the held version itself lists. models_cache.json
 * is rewritten by whichever codex ran last (an older session, the desktop app), so a list fetched by any other
 * version proves nothing: keep the alias where it is and say so.
 */
export function holdModelBumps(findings: ModelFinding[], held: string, listVersion: string | null): ModelFinding[] {
  if (listVersion === held) return findings;
  return findings.map(({ to, ...finding }) => to
    ? { ...finding, status: "OK", note: `newer ${to} published; not switched: codex is held at ${held} and the model list is from ${listVersion ?? "an unknown version"}` }
    : finding);
}

/** Families published in the catalog that no alias follows (e.g. a new gpt-*-nova). */
export function newFamilies(provider: "codex" | "claude", catalog: Set<string>, known: string[], since: string, released: Map<string, string>): string[] {
  const out: string[] = [];
  for (const [family, newest] of newestByFamily(provider, catalog)) {
    if (known.includes(family)) continue;
    if ((released.get(newest.id) ?? "") < since) continue; // only families that appeared recently
    out.push(newest.id);
  }
  return out.sort();
}

export interface CliStatus {
  name: string;
  installed: string | null;
  latest: string | null;
  running: number;          // processes using this binary
  updater: "self" | "in-place" | "none";
  status: "OK" | "UPGRADE" | "DEFERRED" | "HELD" | "ESCALATE" | "UNKNOWN";
  held?: string;            // version set by sync-check --hold
  note?: string;
}

/** self = versioned install dir (running sessions keep their binary) → safe any time; in-place → only when idle. */
export function planCli(cli: Omit<CliStatus, "status" | "note">): CliStatus {
  if (cli.held) {
    if (!cli.installed) return { ...cli, status: "UNKNOWN", note: `version unreadable; held at ${cli.held}, not upgraded` };
    if (cli.installed === cli.held) return { ...cli, status: "HELD", note: `held at ${cli.held}; resume with claudex-switch sync-check --unhold ${cli.name}` };
    return {
      ...cli,
      status: "ESCALATE",
      note: `held at ${cli.held} but ${cli.installed} is installed: something else changed it. Reinstall ${cli.held}, `
        + `or accept it with claudex-switch sync-check --hold ${cli.name}@${cli.installed}, or resume with --unhold ${cli.name}`,
    };
  }
  if (!cli.installed || !cli.latest) return { ...cli, status: "UNKNOWN", note: "version unreadable" };
  const have = parseVersion(cli.installed);
  const want = parseVersion(cli.latest);
  if (compareVersions(want, have) <= 0) return { ...cli, status: "OK" };
  if (want[0] !== have[0]) return { ...cli, status: "ESCALATE", note: `major ${have[0]} → ${want[0]}; check by hand` };
  if (cli.updater === "none") return { ...cli, status: "ESCALATE", note: "no updater known" };
  if (cli.updater === "in-place" && cli.running > 0) {
    return { ...cli, status: "DEFERRED", note: `${cli.running} running process(es) use this binary; retry next run` };
  }
  return { ...cli, status: "UPGRADE" };
}

export interface SyncReport {
  at: string;
  sources: Record<string, string>;
  cli: CliStatus[];
  models: ModelFinding[];
  newFamilies: string[];
  escalations: string[];
}

export function escalations(cli: CliStatus[], models: ModelFinding[], families: string[], sourceErrors: string[]): string[] {
  return [
    ...sourceErrors,
    ...cli.filter((c) => c.status === "ESCALATE").map((c) => `cli ${c.name} ${c.installed} → ${c.latest}: ${c.note}`),
    ...models.filter((m) => m.status === "ESCALATE").map((m) => `${m.provider} ${m.alias} ${m.target}${m.to ? ` → ${m.to}` : ""}: ${m.note}`),
    ...families.map((id) => `new model family ${id}: no alias follows it; decide whether to add one`),
  ];
}

export function renderReport(report: SyncReport): string {
  const lines = [`claudex-switch sync-check ${report.at}  (${Object.entries(report.sources).map(([k, v]) => `${k} ${v}`).join(" · ")})`, "CLI"];
  for (const c of report.cli) {
    lines.push(`  ${c.name.padEnd(9)} ${String(c.installed ?? "?").padEnd(9)} → latest ${String(c.latest ?? "?").padEnd(9)} ${c.status}${c.note ? `: ${c.note}` : ""}`);
  }
  lines.push("MODELS (alias → target)");
  for (const m of report.models) {
    lines.push(`  ${m.provider} ${m.alias.padEnd(6)} ${m.target.padEnd(18)} ${m.status}${m.to ? ` → ${m.to}` : ""}${m.note ? ` · ${m.note}` : ""}`);
  }
  if (report.escalations.length) {
    lines.push("ESCALATE (ROOT)");
    for (const e of report.escalations) lines.push(`  - ${e}`);
  }
  const bumps = report.models.filter((m) => m.status === "AUTO_BUMP").length;
  lines.push(`result: ${bumps} auto bump(s), ${report.cli.filter((c) => c.status === "UPGRADE").length} CLI upgrade(s), `
    + `${report.cli.filter((c) => c.status === "DEFERRED").length} deferred, `
    + `${report.cli.filter((c) => c.status === "HELD").length} held, ${report.escalations.length} escalation(s)`);
  return lines.join("\n");
}
