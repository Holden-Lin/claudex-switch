// Write a file in one step: a concurrent reader either sees the previous
// complete contents or the new complete contents, never a truncated/partial
// write. Temporary files live next to the target so rename is atomic.
import { rename, rm, writeFile } from "node:fs/promises";
import { renameSync, unlinkSync, writeFileSync } from "node:fs";

let sequence = 0;

function temporaryPath(path) {
  sequence += 1;
  return `${path}.${process.pid}.${sequence}.${Math.random().toString(36).slice(2)}.tmp`;
}

export function writeFileAtomicSync(path, data, options = {}) {
  const temporary = temporaryPath(path);
  try {
    writeFileSync(temporary, data, options);
    renameSync(temporary, path);
  } catch (error) {
    try {
      unlinkSync(temporary);
    } catch {}
    throw error;
  }
}

export async function writeFileAtomic(path, data, options = {}) {
  const temporary = temporaryPath(path);
  try {
    await writeFile(temporary, data, options);
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}
