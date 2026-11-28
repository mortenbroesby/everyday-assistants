import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";

const config = JSON.parse(
  readFileSync(new URL("../.codex/hooks.json", import.meta.url), "utf8"),
);
const route = config.hooks.PreToolUse.find(({ hooks }) =>
  hooks.some(({ command }) => command.includes("jcodemunch-search")),
);
const repo = process.cwd();

test("forwards upstream strict decisions for both Codex shell payloads", (t) => {
  const bin = mkdtempSync(join(tmpdir(), "jcm-hook-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(
    join(bin, "jcodemunch-mcp"),
    `#!/usr/bin/env node
const input = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
if (process.argv[2] !== "hook-pretooluse" || input.tool_name !== "Bash" ||
    input.cwd !== process.cwd() || process.env.JCODEMUNCH_ENFORCE !== "strict") process.exit(1);
console.log(JSON.stringify({hookSpecificOutput:{hookEventName:"PreToolUse",
permissionDecision:"deny", permissionDecisionReason:input.tool_input.command}}));
`,
    { mode: 0o755 },
  );
  const run = (payload) => {
    assert.match(payload.tool_name, new RegExp(route.matcher));
    return spawnSync("sh", ["-c", route.hooks[0].command], {
      input: JSON.stringify(payload),
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: bin + delimiter + process.env.PATH,
        JCODEMUNCH_ENFORCE: undefined,
      },
    });
  };
  for (const payload of [
    {
      tool_name: "exec_command",
      cwd: "/",
      tool_input: { cmd: "rg Widget apps", workdir: repo },
    },
    { tool_name: "Bash", cwd: repo, tool_input: { command: "rg Widget apps" } },
  ]) {
    const result = run(payload);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).hookSpecificOutput, {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "rg Widget apps",
    });
  }
  const ordinary = run({
    tool_name: "Bash",
    cwd: repo,
    tool_input: { command: "git status" },
  });
  assert.equal(ordinary.status, 0);
  assert.equal(ordinary.stdout, "");
});
