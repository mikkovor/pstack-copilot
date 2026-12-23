#!/usr/bin/env node

import { execFile, execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN = join(ROOT, "pstack");
const SKILLS = join(PLUGIN, "skills");
const CI_ONLY = process.argv.includes("--ci");

function copilot(args, { pluginDir = true } = {}) {
  return JSON.parse(execFileSync("copilot", [...(pluginDir ? ["--plugin-dir", PLUGIN] : []), ...args, "--json"], { encoding: "utf8" }));
}

// Starts each agent against a local stand-in for the model, so the check needs no Copilot login and no AI credits.
async function agentProblems(agents) {
  const server = createServer((request, response) => {
    const answer = { choices: [{ index: 0, delta: { role: "assistant", content: "ok" }, finish_reason: "stop" }] };
    request.resume().on("end", () => {
      response.writeHead(200, { "content-type": "text/event-stream" }).end(`data: ${JSON.stringify(answer)}\n\ndata: [DONE]\n\n`);
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const home = mkdtempSync(join(tmpdir(), "pstack-verify-"));
  const env = {
    ...process.env,
    COPILOT_HOME: home,
    COPILOT_OFFLINE: "true",
    COPILOT_PROVIDER_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`,
    COPILOT_MODEL: "stand-in",
  };
  const start = async (agent) => {
    const run = promisify(execFile)("copilot", ["--plugin-dir", PLUGIN, "--no-custom-instructions", "--agent", agent, "-p", "ping"], { env });
    run.child.stdin.end();
    return run.then(() => undefined, (error) => `${error.stdout ?? ""}${error.stderr ?? ""}`.trim() || error.message);
  };
  try {
    const problems = [];
    if (!(await start("pstack:no-such-agent"))) problems.push("Copilot CLI started an agent that does not exist, so the agent check proves nothing");
    for (const agent of agents) {
      const error = await start(agent);
      if (error) problems.push(`Copilot CLI cannot start ${agent}: ${error.slice(0, 200)}`);
    }
    return problems;
  } finally {
    server.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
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
const agentFailures = await agentProblems(expected);
problems.push(...agentFailures);

problems.push(...checkMjsSyntax(PLUGIN));
problems.push(...checkHelpers());

console.log(`pstack ${plugin?.version ?? "plugin-dir"}: ${loaded.length} of ${wanted.length} skills load from ${PLUGIN}`);
if (agentFailures.length === 0) console.log(`agents that start: ${expected.join(", ")}`);
for (const entry of shadowed) console.log(`SHADOWED ${entry}`);
for (const problem of problems) console.log(`FAIL ${problem}`);
if (shadowed.length > 0) console.log("Another copy of these skills wins over the plugin. Remove it to use the plugin's copy.");
process.exit(problems.length > 0 || shadowed.length > 0 ? 1 : 0);
