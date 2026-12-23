// Every name, command and link the Wrapped report shows, in one place, so the
// cards, the page, the terminal and the npm entry never drift apart.

export const BRAND = "Claudex Switch";
export const NPM_PACKAGE = "@claudex-switch/wrapped";
/** What a stranger types after seeing a shared card. */
export const WRAPPED_COMMAND = `npx ${NPM_PACKAGE}`;
/** What an installed claudex-switch user types. */
export const INSTALLED_COMMAND = "claudex-switch wrapped";
export const REPO_URL = "https://github.com/Holden-Lin/claudex-switch";
/** The repo link as it reads in plain text. */
export const REPO_TEXT = "github.com/Holden-Lin/claudex-switch";

/** README section with the install commands, per language. */
export function installUrl(lang: "zh" | "en"): string {
  return lang === "zh" ? `${REPO_URL}#-极速安装` : `${REPO_URL}/blob/main/README.en.md#-quick-install`;
}

/** File name stem for the saved report and its images: Claudex-Switch-Wrapped-2026. */
export function fileStem(year: number): string {
  return `Claudex-Switch-Wrapped-${year}`;
}

/** Standalone bundle also works before the npm first publication. */
export const DIRECT_COMMAND = "curl -fL https://raw.githubusercontent.com/Holden-Lin/claudex-switch/main/dist/claudex-switch.js -o claudex-switch.js && node ./claudex-switch.js wrapped";
