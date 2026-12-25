import { execFileSync } from "child_process";
import { join } from "path";
import type { ShareLang } from "./share/share";

const LANGUAGE_TAG = /[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]+)*/g;

/** macOS's own language list, most preferred first ([] when it cannot be read). */
function macLanguages(): string[] {
  try {
    const out = execFileSync("defaults", ["read", "-g", "AppleLanguages"], { encoding: "utf-8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] });
    return out.match(LANGUAGE_TAG) ?? [];
  } catch {
    return [];
  }
}

/** The languages in `reg query` output for a REG_MULTI_SZ value, printed as `zh-CN\0en-US`. */
export function parseRegLanguages(out: string): string[] {
  const value = /REG_(?:MULTI_)?SZ[ \t]+(.+)/.exec(out)?.[1];
  return value?.split("\\0").flatMap((v) => v.match(LANGUAGE_TAG) ?? []) ?? [];
}

/** Windows' display language: the one the user picked, else the one it was installed in. */
function windowsLanguages(): string[] {
  const reg = join(process.env.SystemRoot || "C:\\Windows", "System32", "reg.exe");
  for (const [key, name] of [
    ["HKCU\\Control Panel\\Desktop", "PreferredUILanguages"],
    ["HKCU\\Control Panel\\Desktop\\MuiCached", "MachinePreferredUILanguages"],
  ] as const) {
    try {
      const found = parseRegLanguages(execFileSync(reg, ["query", key, "/v", name], { encoding: "utf-8", timeout: 2000, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }));
      if (found.length) return found;
    } catch {
      // Not set: try the next one.
    }
  }
  return [];
}

function systemLanguagesHere(): string[] {
  if (process.platform === "darwin") return macLanguages();
  if (process.platform === "win32") return windowsLanguages();
  return [];
}

/**
 * The language this person reads. A terminal's LANG is often en_US.UTF-8 on a
 * machine used in another language, so an English LANG only counts after the
 * system's own list. LC_ALL and LC_MESSAGES are explicit choices and come first.
 */
export function detectLang(env: NodeJS.ProcessEnv = process.env, systemLanguages: () => string[] = systemLanguagesHere): ShareLang {
  const real = (locale?: string) => (locale && !/^(C|POSIX)(\.|$)/i.test(locale) ? locale : "");
  const supported = (locale: string) => /^(zh|ja|en)(?![a-z])/i.exec(locale)?.[1]?.toLowerCase() as ShareLang | undefined;
  const chosen = real(env.LC_ALL) || real(env.LC_MESSAGES);
  if (chosen) return supported(chosen) ?? "en";
  const lang = real(env.LANG);
  if (lang && supported(lang) !== "en") return supported(lang) ?? "en";
  for (const l of systemLanguages()) {
    const found = supported(l);
    if (found) return found;
  }
  return supported(lang || Intl.DateTimeFormat().resolvedOptions().locale) ?? "en";
}
