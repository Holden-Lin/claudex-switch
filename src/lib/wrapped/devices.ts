import { execFileSync } from "child_process";
import { createHash } from "crypto";
import { readFile, writeFile } from "fs/promises";
import { homedir, hostname } from "os";
import { gunzipSync, gzipSync } from "zlib";
import { dedupeCommits } from "../git-lines";
import { localDay } from "./analyze";
import { TOOLS, WARNINGS, type CodexCache, type DeviceInfo, type PromptEvent, type RepoCommit, type Tool, type Turn, type UsageEvent, type Ping, type WrappedData, type Warning } from "./collect";

// One year across several machines. Each machine exports its events (before
// any totals are made), another machine imports them, and the merged events
// are analysed once — never summed reports. Copies of the same history on two
// machines (a synced ~/.claude, a moved ~/.codex, one repo cloned three
// times) are counted once, by the ids the tools themselves record.
//
// An export holds figures and identities only: no prompt text, no paths (a
// working folder becomes its project name), no conversation, no code, no
// account. Commit subjects are hashed; file paths inside repos stay so the
// most-edited file and top language still work.

export const EXPORT_FORMAT = "claudex-wrapped-export";

const hash = (text: string) => createHash("sha256").update(text).digest("hex");

/** The kind of machine, from the model name only: no serial number or host name. */
function machineKind(): string {
  if (process.platform === "darwin") {
    try {
      const out = execFileSync("system_profiler", ["SPHardwareDataType", "-json"], { encoding: "utf-8", timeout: 8000, stdio: ["ignore", "pipe", "ignore"] });
      const name = JSON.parse(out)?.SPHardwareDataType?.[0]?.machine_name;
      if (typeof name === "string" && /^[A-Za-z0-9 ]{2,40}$/.test(name) && !/^(unknown|unknown model|n\/a)$/i.test(name)) return name;
    } catch {}
    try {
      const model = execFileSync("sysctl", ["-n", "hw.model"], { encoding: "utf-8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }).trim();
      for (const kind of ["MacBook Pro", "MacBook Air", "MacBook", "Mac mini", "Mac Studio", "Mac Pro", "iMac"]) {
        if (model.startsWith(kind.replace(/ /g, ""))) return kind;
      }
    } catch {}
    return "Mac";
  }
  if (process.platform === "win32") return "Windows PC";
  if (process.platform === "linux") return "Linux";
  return process.platform;
}

export function localDevice(env: NodeJS.ProcessEnv = process.env): DeviceInfo {
  const host = hostname();
  const label = env.CLAUDEX_WRAPPED_DEVICE_NAME?.trim() || host.replace(/\.local$/, "");
  return { id: hash(`${host}\0${homedir()}`).slice(0, 12), label: label.slice(0, 40), kind: machineKind() };
}

type Row = Array<string | number | null>;

export interface ExportFile {
  format: typeof EXPORT_FORMAT;
  v: 1;
  year: number;
  createdAt: string;
  device: DeviceInfo;
  /** [tool, at, tokens, cacheRead|null, model, session|null, project|null, and for an estimate low, high] */
  usage: Row[];
  /** [tool, at, project|null] */
  prompts: Row[];
  /** [tool, at, steps, durationMs] */
  turns: Row[];
  /** [tool, at, session, project|null] */
  pings: Row[];
  /** [hash, contentKeyHash, at, added, deleted, repo, files, claudeModel|null] */
  commits: Array<Array<string | number | string[] | null>>;
  repos: string[];
  repoBorn: Record<string, string>;
  repoRoots: Record<string, string[]>;
  repoOrigins?: Record<string, string[]>;
  warnings: Warning[];
  codexCache: CodexCache;
}

export function exportData(data: WrappedData, device: DeviceInfo): ExportFile {
  const project = (cwd: string | null) => (cwd ? data.projectOf[cwd] ?? null : null);
  // A log without a session id is keyed by its file path: send a hash of it, never the path.
  const session = <T extends string | null>(id: T): T => (id && /[\\/]/.test(id) ? hash(id).slice(0, 32) : id) as T;
  return {
    format: EXPORT_FORMAT,
    v: 1,
    year: data.year,
    createdAt: new Date().toISOString(),
    device,
    usage: data.usage.map((u) => [u.tool, u.at, u.tokens, u.cacheRead ?? null, u.model, session(u.session), project(u.cwd), ...(u.range ?? [])]),
    prompts: data.prompts.map((p) => [p.tool, p.at, project(p.cwd)]),
    turns: data.turns.map((t) => [t.tool, t.at, t.steps, t.durationMs]),
    pings: data.pings.map((p) => [p.tool, p.at, session(p.session), project(p.cwd)]),
    commits: data.commits.map((c) => [c.hash, hash(c.contentKey), c.at, c.added, c.deleted, c.repo, c.files, c.claudeModel ?? null]),
    repos: [...new Set(data.commits.map((c) => c.repo).concat(Object.keys(data.repoBorn)))].sort(),
    repoBorn: data.repoBorn,
    repoRoots: data.repoRoots ?? {},
    repoOrigins: data.repoOrigins ?? {},
    warnings: data.warnings,
    codexCache: data.codexCache,
  };
}

export function encodeExport(file: ExportFile): Buffer {
  return gzipSync(Buffer.from(JSON.stringify(file)));
}

export async function writeExport(path: string, file: ExportFile): Promise<void> {
  if (path === "-") {
    await new Promise<void>((resolve, reject) => process.stdout.write(encodeExport(file), (err) => (err ? reject(err) : resolve())));
  } else {
    await writeFile(path, encodeExport(file));
  }
}

// ------------------------------------------------------------------ reading

const str = (v: unknown, max = 200): string | null => (typeof v === "string" && v.length <= max ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const tool = (v: unknown): Tool | null => (TOOLS.includes(v as Tool) ? (v as Tool) : null);

/** An export file, checked field by field: anything malformed is dropped, not trusted. */
export function parseExport(bytes: Buffer): ExportFile {
  let raw: any;
  try {
    raw = JSON.parse((bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes).toString("utf-8"));
  } catch {
    throw new Error("not a Wrapped export file");
  }
  if (raw?.format !== EXPORT_FORMAT || raw.v !== 1) throw new Error("not a Wrapped export file (format or version)");
  const year = num(raw.year);
  const d = raw.device ?? {};
  const device = { id: str(d.id, 64), label: str(d.label, 40), kind: str(d.kind, 40) };
  if (!year || !device.id || !/^[0-9a-f]{6,64}$/.test(device.id)) throw new Error("export file has no year or device");
  const rows = (v: unknown): any[][] => (Array.isArray(v) ? v.filter(Array.isArray) : []);
  const names = (v: unknown) => (Array.isArray(v) ? v.map((x) => str(x, 120)).filter((x): x is string => x !== null) : []);
  const record = <T>(v: unknown, map: (x: unknown) => T | null): Record<string, T> => {
    const out: Record<string, T> = {};
    if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { const m = map(x); if (k.length <= 120 && m !== null) out[k] = m; }
    return out;
  };
  return {
    format: EXPORT_FORMAT, v: 1, year, createdAt: str(raw.createdAt, 40) ?? "",
    device: { id: device.id, label: device.label ?? "device", kind: device.kind && !/^(unknown|unknown model|n\/a)$/i.test(device.kind) ? device.kind : "Computer" },
    usage: rows(raw.usage).filter((r) => tool(r[0]) && num(r[1]) !== null && num(r[2]) !== null)
      .map((r) => [r[0], r[1], r[2], num(r[3]), str(r[4], 120) ?? "unknown", str(r[5], 300), str(r[6], 120), ...(num(r[7]) !== null && num(r[8]) !== null ? [r[7], r[8]] : [])]),
    prompts: rows(raw.prompts).filter((r) => tool(r[0]) && num(r[1]) !== null).map((r) => [r[0], r[1], str(r[2], 120)]),
    turns: rows(raw.turns).filter((r) => tool(r[0]) && num(r[1]) !== null).map((r) => [r[0], r[1], num(r[2]) ?? 0, num(r[3]) ?? 0]),
    pings: rows(raw.pings).filter((r) => tool(r[0]) && num(r[1]) !== null && str(r[2], 300)).map((r) => [r[0], r[1], r[2], str(r[3], 120)]),
    commits: rows(raw.commits).filter((r) => str(r[0], 64) && str(r[1], 64) && num(r[2]) !== null && str(r[5], 120))
      .map((r) => [r[0], r[1], r[2], num(r[3]) ?? 0, num(r[4]) ?? 0, r[5], names(r[6]).slice(0, 500), str(r[7], 60)]),
    repos: names(raw.repos),
    repoBorn: record(raw.repoBorn, (x) => (typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null)),
    repoRoots: record(raw.repoRoots, (x) => (Array.isArray(x) ? names(x).filter((h) => /^[0-9a-f]{7,64}$/.test(h)) : null)),
    repoOrigins: record(raw.repoOrigins, (x) => (Array.isArray(x) ? names(x).filter((h) => /^[0-9a-f]{64}$/.test(h)) : null)),
    warnings: (Array.isArray(raw.warnings) ? raw.warnings : []).filter((w: unknown) => WARNINGS.includes(w as Warning)),
    codexCache: {
      tokens: num(raw.codexCache?.tokens) ?? 0,
      cacheRead: num(raw.codexCache?.cacheRead) ?? 0,
      ...(raw.codexCache?.bySession
        ? { bySession: record(raw.codexCache.bySession, (x) => (Array.isArray(x) && num(x[0]) !== null && num(x[1]) !== null ? [x[0], x[1]] as [number, number] : null)) }
        : {}),
    },
  };
}

export async function readExport(path: string): Promise<ExportFile> {
  return parseExport(await readFile(path));
}

// ------------------------------------------------------------------ merging

const PROJECT = "@project:";

export interface MergeResult {
  data: WrappedData;
  /** Imports left out, and why. */
  skipped: Array<{ device: DeviceInfo; reason: "this-machine" | "same-device" | "other-year" }>;
}

/**
 * This machine's data plus other machines' exports, as one WrappedData. Every
 * copy of a session, commit, prompt or turn counts once; a session found on
 * several machines is taken whole from the machine that has most of it.
 */
export function mergeData(local: WrappedData, here: DeviceInfo, imports: ExportFile[]): MergeResult {
  const skipped: MergeResult["skipped"] = [];
  const devices: DeviceInfo[] = [here];
  const kept: ExportFile[] = [];
  for (const file of imports) {
    if (file.year !== local.year) skipped.push({ device: file.device, reason: "other-year" });
    else if (file.device.id === here.id) skipped.push({ device: file.device, reason: "this-machine" });
    else if (devices.some((d) => d.id === file.device.id)) skipped.push({ device: file.device, reason: "same-device" });
    else {
      devices.push(file.device);
      kept.push(file);
    }
  }

  // Match all groups of a name, including groups first seen on an imported machine.
  // The same remote can have rewritten history or a shallow clone with a different root.
  const roots: Record<string, string[]> = { ...(local.repoRoots ?? {}) };
  const origins: Record<string, string[]> = { ...(local.repoOrigins ?? {}) };
  const projectOf: Record<string, string> = { ...local.projectOf };
  const repoBorn: Record<string, string> = { ...local.repoBorn };
  const localNames = new Set([...Object.values(local.projectOf), ...local.commits.map((c) => c.repo)]);
  const taken = new Set(localNames);
  const groups = new Map([...localNames].map((name) => [name, [name]]));
  const renames = kept.map((file) => {
    const rename = new Map<string, string>();
    for (const name of new Set([...file.repos, ...Object.keys(file.repoRoots), ...Object.keys(file.repoOrigins ?? {})])) {
      const theirs = file.repoRoots[name] ?? [];
      const theirOrigins = file.repoOrigins?.[name] ?? [];
      const candidates = groups.get(name) ?? [];
      const match = candidates.find((candidate) => {
        const mine = roots[candidate] ?? [];
        const myOrigins = origins[candidate] ?? [];
        return theirs.some((h) => mine.includes(h)) || theirOrigins.some((h) => myOrigins.includes(h))
          || (mine.length + myOrigins.length === 0) || (theirs.length + theirOrigins.length === 0);
      });
      let final = match ?? name;
      if (!match && taken.has(final)) {
        const kind = /^(unknown|n\/a)$/i.test(file.device.kind) ? "Computer" : file.device.kind;
        const base = name + " · " + kind;
        final = base;
        let index = 2;
        while (taken.has(final)) final = base + " " + index++;
      }
      rename.set(name, final);
      roots[final] = [...new Set([...(roots[final] ?? []), ...theirs])];
      origins[final] = [...new Set([...(origins[final] ?? []), ...theirOrigins])];
      if (!match) groups.set(name, [...candidates, final]);
      taken.add(final);
    }
    return rename;
  });
  const nameIn = (i: number, name: string | null) => (name === null ? null : renames[i]!.get(name) ?? name);

  // Events from every machine, tagged with where they were recorded.
  const usage: UsageEvent[] = local.usage.map((u) => ({ ...u, device: here.id }));
  const prompts: PromptEvent[] = local.prompts.map((p) => ({ ...p, device: here.id }));
  const turns: Turn[] = local.turns.map((t) => ({ ...t, device: here.id }));
  const pings: Ping[] = local.pings.map((p) => ({ ...p, device: here.id }));
  const commitSets: RepoCommit[][] = [local.commits.map((c) => ({ ...c, contentKey: hash(c.contentKey), device: here.id }))];
  const warnings = new Set<Warning>(local.warnings);
  kept.forEach((file, i) => {
    const id = file.device.id;
    const cwd = (name: string | null) => {
      const final = nameIn(i, name);
      if (final === null) return null;
      projectOf[PROJECT + final] = final;
      return PROJECT + final;
    };
    for (const r of file.usage) {
      usage.push({ tool: r[0] as Tool, at: r[1] as number, tokens: r[2] as number, cacheRead: (r[3] as number | null) ?? undefined, model: r[4] as string, session: r[5] as string | null, cwd: cwd(r[6] as string | null), ...(r.length > 7 ? { range: [r[7], r[8]] as [number, number] } : {}), device: id });
    }
    for (const r of file.prompts) prompts.push({ tool: r[0] as Tool, at: r[1] as number, cwd: cwd(r[2] as string | null), text: "", device: id });
    for (const r of file.turns) turns.push({ tool: r[0] as Tool, at: r[1] as number, steps: r[2] as number, durationMs: r[3] as number, device: id });
    for (const r of file.pings) pings.push({ tool: r[0] as Tool, at: r[1] as number, session: r[2] as string, cwd: cwd(r[3] as string | null), device: id });
    commitSets.push(file.commits.map((r) => {
      const at = r[2] as number;
      return { hash: r[0] as string, contentKey: r[1] as string, at, day: localDay(at), hour: new Date(at).getHours(), added: r[3] as number, deleted: r[4] as number, repo: nameIn(i, r[5] as string)!, files: r[6] as string[], ...(r[7] ? { claudeModel: r[7] as string } : {}), device: id };
    }));
    for (const [name, born] of Object.entries(file.repoBorn)) {
      const final = nameIn(i, name)!;
      if (!repoBorn[final] || born < repoBorn[final]!) repoBorn[final] = born;
    }
    for (const w of file.warnings) warnings.add(w);
  });

  // A session seen on several machines: keep the machine with the most of it.
  const perSession = new Map<string, Map<string, number>>();
  for (const u of usage) {
    if (!u.session) continue;
    const key = `${u.tool}\0${u.session}`;
    const byDevice = perSession.get(key) ?? new Map<string, number>();
    byDevice.set(u.device!, (byDevice.get(u.device!) ?? 0) + u.tokens);
    perSession.set(key, byDevice);
  }
  const owner = new Map<string, string>();
  const duplicates = { tokens: 0, sessions: 0, commits: 0, prompts: 0 };
  for (const [key, byDevice] of perSession) {
    const ranked = [...byDevice].sort((a, b) => b[1] - a[1] || devices.findIndex((d) => d.id === a[0]) - devices.findIndex((d) => d.id === b[0]));
    owner.set(key, ranked[0]![0]);
    if (ranked.length > 1) {
      duplicates.sessions++;
      for (const [, tokens] of ranked.slice(1)) duplicates.tokens += tokens;
    }
  }
  // Codex cache split, per thread: a thread on several machines counts once, from its owner.
  const cacheSources: Array<[string, CodexCache]> = [[here.id, local.codexCache], ...kept.map((f) => [f.device.id, f.codexCache] as [string, CodexCache])];
  const cacheOf = new Map<string, { device: string; value: [number, number] }>();
  const codexCache: CodexCache = { tokens: 0, cacheRead: 0, bySession: {} };
  for (const [device, cache] of cacheSources) {
    const entries = Object.entries(cache.bySession ?? {});
    if (!entries.length) {
      // An export without per-thread figures: its totals as they are.
      codexCache.tokens += cache.tokens;
      codexCache.cacheRead += cache.cacheRead;
      continue;
    }
    for (const [id, value] of entries) {
      const seen = cacheOf.get(id);
      const ownerDevice = owner.get(`codex\0${id}`);
      if (!seen || (ownerDevice === device && seen.device !== device)) cacheOf.set(id, { device, value });
    }
  }
  for (const [id, { value }] of cacheOf) {
    codexCache.tokens += value[0];
    codexCache.cacheRead += value[1];
    codexCache.bySession![id] = value;
  }

  // Other events: a copy is the same record found on a second machine. Two
  // equal records on one machine are left as that machine reported them.
  const acrossDevices = <T extends { device?: string }>(items: T[], key: (item: T) => string, dropped?: (item: T) => void): T[] => {
    const firstOn = new Map<string, string | undefined>();
    return items.filter((item) => {
      const k = key(item);
      if (!firstOn.has(k)) { firstOn.set(k, item.device); return true; }
      if (firstOn.get(k) === item.device) return true;
      dropped?.(item);
      return false;
    });
  };
  const ownedBy = (tool: Tool, session: string | null, device?: string) => !session || (owner.get(`${tool}\0${session}`) ?? device) === device;
  const mergedUsage = acrossDevices(
    usage.filter((u) => ownedBy(u.tool, u.session, u.device)),
    // Session events are settled above; helper runs (no session) match on time, size and model.
    // Claude Code usage without a session is a day of its statistics file: a synced copy may be newer, so not on size.
    (u) => (u.session ? `s\0${u.device}\0${u.tool}\0${u.session}\0${u.at}\0${u.tokens}` : `h\0${u.tool}\0${u.at}\0${u.tool === "claude" ? "" : u.tokens}\0${u.model}`),
    (u) => { duplicates.tokens += u.tokens; },
  );
  const mergedPrompts = acrossDevices(prompts, (p) => `${p.tool}\0${p.at}`, () => { duplicates.prompts++; });
  const mergedTurns = acrossDevices(turns, (t) => `${t.tool}\0${t.at}\0${t.steps}\0${t.durationMs}`);
  const mergedPings = acrossDevices(pings.filter((p) => ownedBy(p.tool, p.session, p.device)), (p) => `${p.tool}\0${p.session}\0${p.at}`);
  const totalCommits = commitSets.reduce((s, set) => s + set.length, 0);
  const unique = dedupeCommits(commitSets);
  duplicates.commits = totalCommits - unique.length;
  const commits = unique.filter((c) => c.day >= `${local.year}` && c.day < `${local.year + 1}`);

  return {
    data: {
      ...local,
      usage: mergedUsage,
      prompts: mergedPrompts,
      turns: mergedTurns,
      pings: mergedPings,
      commits,
      repos: [...local.repos, ...kept.flatMap((file, i) => file.repos.map((r) => nameIn(i, r)!)).filter((r) => !localNames.has(r))],
      warnings: [...warnings],
      codexCache,
      repoBorn,
      repoRoots: roots,
      repoOrigins: origins,
      projectOf,
      devices,
      duplicates,
    },
    skipped,
  };
}
