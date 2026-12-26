---
name: wrapped-device-sync
description: Export, transfer, and merge your own AI coding usage and git activity from several computers into one Claudex Switch Wrapped report without npx. Use for manual cross-device Wrapped sync, private export files, or collecting from chosen machines over existing SSH.
---

# Merge Wrapped data across your computers

Use the Wrapped collector on each source device and merge its `.wrapped` export on the main device. The result is a private usage report. For conversation migration, account migration, or project-file sync, use the relevant tool's workflow.

## Choose how to run Wrapped

- Use `claudex-switch wrapped` if Claudex Switch is already installed. `claudex-switch help` lists the command.
- If the user prefers a standalone file, use Node.js with `dist/claudex-switch.js` from their checkout, or download that file from a pinned [official release tag](https://github.com/Holden-Lin/claudex-switch/releases). Prefer the same release on all devices. Here is an example using `v1.50.0`:

  ```sh
  curl -fL https://raw.githubusercontent.com/Holden-Lin/claudex-switch/v1.50.0/dist/claudex-switch.js -o ./claudex-switch-v1.50.0.mjs
  node ./claudex-switch-v1.50.0.mjs wrapped --lang en --year 2026 --export ./laptop-2026.wrapped
  ```

  Substitute `node ./claudex-switch-v1.50.0.mjs wrapped` for `claudex-switch wrapped` in the examples below. Some local databases and compressed records need a recent Node release. Surface any source warnings from the collector.

## Export, transfer, and merge

1. Identify the main device, source devices, report year, and private transfer location from the request. Collect on each source as the user who owns the tool history. On the main device Wrapped reads its own history automatically.
2. Export once per source, using the same `--year` and a distinct filename. If a source needs extra repositories, add `--scan <folder>` on that source.

   ```sh
   claudex-switch wrapped --year 2026 --export ./laptop-2026.wrapped
   ```

3. Transfer only the `.wrapped` files using the user's chosen method, such as AirDrop, a USB drive, a private sync folder, or SFTP over existing SSH. With confirmed access to a source, you can run the export there and collect the file over that connection. Use the user's trusted hosts and existing SSH settings. Use explicit remote export and file transfer because the built-in `--host` and `--multi` paths can fall back to `npx`.
4. On the main device import the newest snapshot for each source. Use `--import` once per file. To refresh the report later, export fresh snapshots and rerun the merge. Within a merge, the first accepted snapshot for a device wins. The collector deduplicates overlapping events and commits before calculating totals.

   ```sh
   claudex-switch wrapped --year 2026 --import ./laptop-2026.wrapped --import ./workstation-2026.wrapped --no-open --out ./wrapped-2026.html
   ```

## Verify and report

- Check stderr for unreadable inputs, wrong years, duplicate devices, and missing or unreadable sources. Wrapped can still create a report when an import fails. Check `已合并 3 台设备的数据` / `Merged from 3 machines` against the devices expected in the example. If needed, run with the same imports and `--json` in place of the HTML output flags and check `devices` and `warnings` locally. The `devices` field is omitted when fewer than two devices are included.
- Return the HTML path, included device count, and any missing exports or coverage gaps. If you cannot access another device, give its exact export command and say which snapshot is still needed.
- Treat exports and the HTML as private. Exports contain usage figures, timestamps, device labels, project names, and file paths relative to repositories. Keep raw history, full prompts, working-directory paths, API keys, `.env` files, and credential stores out of the transfer and chat.
