import { execFileSync } from "child_process";
import type { ShareLang } from "./share/share";

/** macOS's own language list, most preferred first ([] elsewhere or when it cannot be read). */
function macLanguages(): string[] {
  if (process.platform !== "darwin") return [];
  try {
    const out = execFileSync("defaults", ["read", "-g", "AppleLanguages"], { encoding: "utf-8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] });
    return out.match(/[A-Za-z]{2,3}(?:[-_][A-Za-z0-9]+)*/g) ?? [];
  } catch {
    return [];
  }
}

/**
 * The language this person reads. A terminal's LANG is often en_US.UTF-8 on a
 * machine used in another language, so an English LANG only counts after the
 * system's own list. LC_ALL and LC_MESSAGES are explicit choices and come first.
 */
export function detectLang(env: NodeJS.ProcessEnv = process.env, systemLanguages: () => string[] = macLanguages): ShareLang {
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
