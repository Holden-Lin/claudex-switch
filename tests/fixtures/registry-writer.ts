import { updateRegistry } from "../../src/providers/codex/registry";
import { addAlias } from "../../src/alias/store";

const [mode, id] = process.argv.slice(2);
if (mode === "account") {
  await updateRegistry(async (registry) => {
    // Make overlapping read-modify-write operations likely even on fast disks.
    await Bun.sleep(10);
    registry.accounts.push({
      account_key: id, alias: id, email: `${id}@example.com`,
      chatgpt_account_id: id, chatgpt_user_id: id,
      account_name: null, plan: null, auth_mode: "chatgpt",
      default_model: "gpt-5.4", created_at: 1, last_used_at: null,
      last_usage: null, last_usage_at: null, last_local_rollout: null,
    });
  });
} else if (mode === "alias") {
  await addAlias(id, { provider: "codex", accountKey: id });
} else {
  throw new Error(`Unknown fixture mode: ${mode}`);
}
