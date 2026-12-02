#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN = join(ROOT, "pstack");
const SKILLS = join(PLUGIN, "skills");
const SESSION_STATE = join(process.env.COPILOT_HOME || join(homedir(), ".copilot"), "session-state");
const CI_ONLY = process.argv.includes("--ci");

function copilot(args, { pluginDir = true } = {}) {
  return JSON.parse(execFileSync("copilot", [...(pluginDir ? ["--plugin-dir", PLUGIN] : []), ...args, "--json"], { encoding: "utf8" }));
}

function disabledMcpFlags() {
  try {
    const out = execFileSync("copilot", ["mcp", "list"], { encoding: "utf8", stdio: "pipe" });
    return out
      .split(/\r?\n/)
      .map((line) => line.match(/^\s{2}([A-Za-z0-9_.-]+)\s+\(/)?.[1])
      .filter(Boolean)
      .flatMap((name) => ["--disable-mcp-server", name]);
  } catch {
    return [];
  }
}

function runAgentProbe(agent, extraFlags) {
  const sessionId = randomUUID();
  try {
    execFileSync(
      "copilot",
      [
        "--plugin-dir",
        PLUGIN,
        "--disable-builtin-mcps",
        "--no-custom-instructions",
        "--sync-session=off",
        "--session-id",
        sessionId,
        ...extraFlags,
        "--agent",
        agent,
        "--model",
        "__verify_probe__",
        "-p",
        "-",
      ],
      { encoding: "utf8", stdio: "pipe" },
    );
    return "";
  } catch (error) {
    return `${error.stdout ?? ""}${error.stderr ?? ""}`;
  } finally {
    rmSync(join(SESSION_STATE, sessionId), { recursive: true, force: true });
  }
}

// Copilot CLI has no agent list command. Older builds printed `available: ...`
// on an unknown --agent; newer builds print only `No such agent: <name>`, so we
// verify the sentinel fails and each expected agent passes agent resolution
// before hitting the bogus --model check (0 AI credits).
function registeredAgents(expected) {
  const mcpFlags = disabledMcpFlags();
  const sentinel = runAgentProbe("pstack:no-such-agent", mcpFlags);
  const listed = sentinel.match(/available: (.*)/)?.[1].trim().split(", ");
  if (listed) return listed;
  if (!sentinel.includes("No such agent: pstack:no-such-agent")) return [];
  return expected.filter((agent) => {
    const out = runAgentProbe(agent, mcpFlags);
    return !out.includes("No such agent:") && /__verify_probe__|is not available/i.test(out);
  });
}

function checkMjsSyntax(dir) {
  const errors = [];
  for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".mjs")) continue;
    const file = join(entry.parentPath, entry.name);
    try {
      execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
    } catch (error) {
      errors.push(`syntax error in ${file}: ${(error.stderr ?? error.message).toString().trim()}`);
    }
  }
  return errors;
}

function checkHelpers() {
  const errors = [];
  if (existsSync(join(PLUGIN, "docs", "harness"))) {
    errors.push("docs/harness still exists; pstack should be compiled Copilot-native without a runtime adapter");
  }
  if (!existsSync(join(SKILLS, "statechart", "scripts", "statechart.cmd"))) {
    errors.push("missing skills/statechart/scripts/statechart.cmd");
  }
  try {
    execFileSync(process.execPath, [join(SKILLS, "poteto-mode", "scripts", "worktree-audit.mjs"), "--help"], { stdio: "pipe" });
  } catch (error) {
    errors.push(`worktree-audit.mjs --help failed: ${(error.stderr ?? error.message).toString().trim()}`);
  }
  try {
    execFileSync(process.execPath, [join(SKILLS, "show-me-your-work", "scripts", "log.mjs")], { stdio: "pipe" });
    errors.push("log.mjs with no arguments should exit non-zero");
  } catch (error) {
    if (error.status !== 1) errors.push(`log.mjs usage check exited ${error.status}, expected 1`);
  }
  try {
    execFileSync(process.execPath, ["--disable-warning=ExperimentalWarning", join(SKILLS, "statechart", "scripts", "statechart.ts")], { stdio: "pipe" });
    errors.push("statechart.ts with no arguments should exit non-zero");
  } catch (error) {
    if (error.status !== 2) errors.push(`statechart.ts usage check exited ${error.status}, expected 2`);
  }
  return errors;
}

const inPlugin = (path) => resolve(path).toLowerCase().startsWith(resolve(SKILLS).toLowerCase() + sep);
const problems = [];

try {
  execFileSync(process.execPath, [join(ROOT, "scripts", "sync.mjs"), "--check"], { stdio: "pipe" });
} catch (error) {
  problems.push(`sync check failed: ${(error.stdout ?? error.stderr ?? error.message).toString().trim()}`);
}

let plugin;
if (!CI_ONLY) {
  const plugins = copilot(["plugin", "list"]);
  plugin =
    plugins.find((entry) => entry.name === "pstack" && entry.source === "external") ?? plugins.find((entry) => entry.name === "pstack");
  if (!plugin) problems.push("copilot plugin list has no pstack entry");
  else if (!plugin.enabled) problems.push("pstack is listed but not enabled");
}

const wanted = readdirSync(SKILLS).filter((name) => existsSync(join(SKILLS, name, "SKILL.md")));
const winner = (listed, name) => listed.find((entry) => entry.name === name);
const withPlugin = copilot(["skill", "list"]);
const loaded = wanted.filter((name) => inPlugin(winner(withPlugin, name)?.path ?? ""));
for (const name of wanted) if (!loaded.includes(name)) problems.push(`--plugin-dir does not load ${name} from the plugin`);

// Personal skills win over an installed plugin but lose to --plugin-dir, so only the user's own config shows shadowing.
let shadowed = [];
if (!CI_ONLY) {
  const asInstalled = copilot(["skill", "list"], { pluginDir: false });
  shadowed = wanted
    .map((name) => winner(asInstalled, name))
    .filter((entry) => entry && !inPlugin(entry.path))
    .map((entry) => `${entry.name} (${entry.path})`);
}

const expected = readdirSync(join(PLUGIN, "com.github.copilot", "agents"))
  .filter((file) => file.endsWith(".agent.md"))
  .map((file) => `pstack:${file.replace(/\.agent\.md$/, "")}`);
const agents = registeredAgents(expected);
for (const agent of expected) if (!agents.includes(agent)) problems.push(`Copilot CLI has no agent ${agent}`);

problems.push(...checkMjsSyntax(PLUGIN));
problems.push(...checkHelpers());

console.log(`pstack ${plugin?.version ?? "plugin-dir"}: ${loaded.length} of ${wanted.length} skills load from ${PLUGIN}`);
console.log(`agents: ${expected.filter((agent) => agents.includes(agent)).join(", ")}`);
for (const entry of shadowed) console.log(`SHADOWED ${entry}`);
for (const problem of problems) console.log(`FAIL ${problem}`);
if (shadowed.length > 0) console.log("Another copy of these skills wins over the plugin. Remove it to use the plugin's copy.");
process.exit(problems.length > 0 || shadowed.length > 0 ? 1 : 0);
