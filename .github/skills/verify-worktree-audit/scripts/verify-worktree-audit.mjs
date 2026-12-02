#!/usr/bin/env node
// Formal property & exhaustive state-matrix verifier for copilot/scripts/worktree-audit.mjs.
// Exercises the real script as a black-box CLI process against synthetic git repositories,
// COPILOT_HOME session stores, and stubbed az/gh forge CLIs.
//
// Usage:
//   node .github/skills/verify-worktree-audit/scripts/verify-worktree-audit.mjs [--trials N] [--seed N] [--target PATH]

import { execFile as execFileCb, execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
const DEFAULT_TARGET = join(REPO_ROOT, "copilot", "scripts", "worktree-audit.mjs");
const PLUGIN_TARGET = join(REPO_ROOT, "pstack", "skills", "poteto-mode", "scripts", "worktree-audit.mjs");
const CSC_PATH = "C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe";

const args = process.argv.slice(2);
let trials = 3;
let seed = 20261130;
let target = DEFAULT_TARGET;

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "--trials") {
    trials = Number(args[++i]);
    if (!Number.isInteger(trials) || trials < 0) {
      console.error("error: --trials must be a non-negative integer");
      process.exit(2);
    }
  } else if (arg === "--seed") {
    const raw = args[++i];
    seed = raw === "random" ? (Date.now() >>> 0) : Number(raw);
    if (!Number.isInteger(seed)) {
      console.error("error: --seed must be an integer or 'random'");
      process.exit(2);
    }
  } else if (arg === "--target") {
    target = resolve(args[++i]);
  } else if (arg === "-h" || arg === "--help") {
    console.log("Usage: node verify-worktree-audit.mjs [--trials N] [--seed N|random] [--target PATH]");
    process.exit(0);
  } else {
    console.error(`error: unknown option: ${arg}`);
    process.exit(2);
  }
}

if (!existsSync(target)) {
  console.error(`error: target script not found: ${target}`);
  process.exit(2);
}

function makeRng(initialSeed) {
  let state = initialSeed >>> 0 || 1;
  return {
    next() {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      return (state >>> 0) / 0x100000000;
    },
    int(max) {
      return Math.floor(this.next() * max);
    },
    pick(arr) {
      return arr[this.int(arr.length)];
    },
    bool(p = 0.5) {
      return this.next() < p;
    },
    shuffle(arr) {
      const out = [...arr];
      for (let i = out.length - 1; i > 0; i--) {
        const j = this.int(i + 1);
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    },
  };
}

async function git(cwd, ...gitArgs) {
  const { stdout } = await execFile("git", ["-C", cwd, ...gitArgs], {
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return stdout.trim();
}

async function commit(cwd, message, files = {}) {
  for (const [rel, content] of Object.entries(files)) {
    const full = join(cwd, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  }
  await git(cwd, "add", "-A");
  await git(cwd, "-c", "user.name=Verify", "-c", "user.email=verify@example.com", "commit", "--allow-empty", "-m", message);
  return git(cwd, "rev-parse", "HEAD");
}

function createForgeStubs(stubDir) {
  mkdirSync(stubDir, { recursive: true });
  let ghSupported = false;

  if (process.platform === "win32") {
    const azCmd = join(stubDir, "az.cmd");
    writeFileSync(
      azCmd,
      `@echo off\r\nif "%WORKTREE_AUDIT_FAKE_AZ%"=="" exit /b 1\r\n"${process.execPath}" -e "process.stdout.write(require('fs').readFileSync(process.env.WORKTREE_AUDIT_FAKE_AZ,'utf8'))"\r\n`,
      "utf8",
    );

    if (existsSync(CSC_PATH)) {
      const csFile = join(stubDir, "gh.cs");
      const exeFile = join(stubDir, "gh.exe");
      writeFileSync(
        csFile,
        [
          "using System;",
          "using System.IO;",
          "class GhStub {",
          "  static int Main() {",
          '    var f = Environment.GetEnvironmentVariable("WORKTREE_AUDIT_FAKE_GH");',
          "    if (string.IsNullOrEmpty(f) || !File.Exists(f)) return 1;",
          "    Console.Write(File.ReadAllText(f));",
          "    return 0;",
          "  }",
          "}",
        ].join("\n"),
        "utf8",
      );
      execFileSync(CSC_PATH, ["/nologo", `/out:${exeFile}`, csFile], { stdio: "pipe" });
      ghSupported = true;
    }
  } else {
    const azBin = join(stubDir, "az");
    writeFileSync(
      azBin,
      `#!/usr/bin/env node\nconst fs = require("node:fs");\nconst p = process.env.WORKTREE_AUDIT_FAKE_AZ;\nif (!p) process.exit(1);\nprocess.stdout.write(fs.readFileSync(p, "utf8"));\n`,
      "utf8",
    );
    chmodSync(azBin, 0o755);

    const ghBin = join(stubDir, "gh");
    writeFileSync(
      ghBin,
      `#!/usr/bin/env node\nconst fs = require("node:fs");\nconst p = process.env.WORKTREE_AUDIT_FAKE_GH;\nif (!p) process.exit(1);\nprocess.stdout.write(fs.readFileSync(p, "utf8"));\n`,
      "utf8",
    );
    chmodSync(ghBin, 0o755);
    ghSupported = true;
  }

  return { ghSupported };
}

async function initRepoWithOrigin(baseDir, name, forge) {
  const originDir = forge === "ado" ? join(baseDir, `${name}-remote`, "_git", "repo") : join(baseDir, `${name}-remote`, "repo.git");
  const mainDir = join(baseDir, `${name}-main`);
  mkdirSync(originDir, { recursive: true });
  mkdirSync(mainDir, { recursive: true });

  await execFile("git", ["init", "--bare", "-b", "main", originDir]);
  await execFile("git", ["init", "-b", "main", mainDir]);
  await commit(mainDir, "init", { "tracked.txt": "base\n", "deleteme.txt": "keep\n" });
  const originRemote = forge === "ado" ? "https://dev.azure.com/fixture/project/_git/repo" : "https://github.com/fixture/repo.git";
  await git(mainDir, "config", `url.${pathToFileURL(originDir).href}.insteadOf`, originRemote);
  await git(mainDir, "remote", "add", "origin", originRemote);
  await git(mainDir, "push", "-u", "origin", "main");
  await execFile("git", ["--git-dir", originDir, "symbolic-ref", "HEAD", "refs/heads/main"]);
  await git(mainDir, "remote", "set-head", "origin", "main");

  return { originDir, mainDir };
}

async function addWorktree(mainDir, wtPath, branch, { baseRef = "origin/main", aheadCommits = 0, detached = false, dirtyMode = "clean", extraBytes = 0 } = {}) {
  mkdirSync(dirname(wtPath), { recursive: true });
  if (detached) {
    await git(mainDir, "worktree", "add", "--detach", wtPath, baseRef);
  } else {
    await git(mainDir, "worktree", "add", "-b", branch, wtPath, baseRef);
  }
  if (aheadCommits > 0 || extraBytes > 0) {
    const files = {};
    for (let i = 0; i < aheadCommits; i++) files[`ahead-${i + 1}.txt`] = `commit ${i + 1}\n`;
    if (extraBytes > 0) files["payload.bin"] = "x".repeat(extraBytes);
    await commit(wtPath, "worktree-commit", files);
  }

  if (dirtyMode === "scratch") {
    writeFileSync(join(wtPath, "scratch.tmp"), "untracked\n", "utf8");
  } else if (dirtyMode === "unstaged") {
    writeFileSync(join(wtPath, "tracked.txt"), "modified unstaged\n", "utf8");
  } else if (dirtyMode === "staged") {
    writeFileSync(join(wtPath, "staged.txt"), "new staged\n", "utf8");
    await git(wtPath, "add", "staged.txt");
  } else if (dirtyMode === "deleted") {
    await git(wtPath, "rm", "-q", "deleteme.txt");
  } else if (dirtyMode === "mixed") {
    writeFileSync(join(wtPath, "tracked.txt"), "modified + scratch\n", "utf8");
    writeFileSync(join(wtPath, "scratch.tmp"), "untracked\n", "utf8");
  }
}

function writeSession(copilotHome, id, { workspaceCwd, workspaceQuoted = false, eventsLines = [], ageDays = 1, workspaceAgeDays = ageDays, eventsAgeDays = ageDays }) {
  const dir = join(copilotHome, "session-state", id);
  mkdirSync(dir, { recursive: true });
  const now = Date.now();

  if (workspaceCwd !== undefined) {
    const wsFile = join(dir, "workspace.yaml");
    const serialized = workspaceQuoted ? `"${workspaceCwd.replace(/\\/g, "\\\\")}"` : workspaceCwd;
    writeFileSync(wsFile, `id: ${id}\ncwd: ${serialized}\n`, "utf8");
    const t = new Date(now - workspaceAgeDays * 86400 * 1000);
    utimesSync(wsFile, t, t);
  }

  if (eventsLines.length > 0) {
    const evFile = join(dir, "events.jsonl");
    writeFileSync(evFile, `${eventsLines.join("\n")}\n`, "utf8");
    const t = new Date(now - eventsAgeDays * 86400 * 1000);
    utimesSync(evFile, t, t);
  }
}

function snapshotTree(rootDir) {
  const map = new Map();
  const stack = [rootDir];
  while (stack.length > 0) {
    const cur = stack.pop();
    for (const entry of readdirSync(cur, { withFileTypes: true })) {
      if (entry.name === ".git") continue;
      const full = join(cur, entry.name);
      const st = lstatSync(full);
      if (st.isSymbolicLink()) continue;
      if (st.isDirectory()) stack.push(full);
      else map.set(full, `${st.size}:${Math.trunc(st.mtimeMs)}`);
    }
  }
  return map;
}

function snapshotsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) {
    if (b.get(k) !== v) return false;
  }
  return true;
}

function parseSize(s) {
  const m = s.match(/^([\d.]+)([BKMGT])$/);
  if (!m) return -1;
  const mul = { B: 1, K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 }[m[2]];
  return Number(m[1]) * mul;
}

async function runAudit({ repoDir, copilotHome, stubDir, azJsonPath, ghJsonPath, baseArg }) {
  const cliArgs = [target];
  if (baseArg) cliArgs.push("-b", baseArg);
  cliArgs.push(repoDir);

  const { stdout } = await execFile(process.execPath, cliArgs, {
    encoding: "utf8",
    env: {
      ...process.env,
      COPILOT_HOME: copilotHome,
      PATH: `${stubDir}${delimiter}${process.env.PATH ?? ""}`,
      WORKTREE_AUDIT_FAKE_AZ: azJsonPath ?? "",
      WORKTREE_AUDIT_FAKE_GH: ghJsonPath ?? "",
      GIT_TERMINAL_PROMPT: "0",
    },
  });

  const lines = stdout.trim().split(/\r?\n/);
  const rows = [];
  for (const line of lines) {
    if (line.startsWith("#") || line.startsWith("SIZE\t") || !line.trim()) continue;
    const [size, age, merged, dirty, remote, pr, lastChat, bucket, worktree] = line.split("\t");
    rows.push({ size, age, merged, dirty, remote, pr, lastChat, bucket, worktree });
  }
  return rows;
}

function normKey(p) {
  const s = resolve(p).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? s.toLowerCase() : s;
}

function indexRows(rows) {
  const map = new Map();
  for (const row of rows) map.set(normKey(row.worktree), row);
  return map;
}

const results = new Map([
  ["P1 hold-wip-dominates", []],
  ["P2 hold-open-pr-dominates", []],
  ["P3 verify-recent-chat-detects-sessions", []],
  ["P4 no-prefix-bleed", []],
  ["P5 unmerged-without-pr-never-safe", []],
  ["P6 structural-and-readonly-safety", []],
  ["P7 hold-untracked-files", []],
]);

function recordFailure(prop, detail) {
  results.get(prop).push(detail);
}

function expectedBucket({ hasWip, hasOpenOrDraftPr, hasRecentSession, hasUntracked, merged, hasAnyPr }) {
  if (hasWip) return "hold-wip";
  if (hasOpenOrDraftPr) return "hold-open-pr";
  if (hasRecentSession) return "verify-recent-chat";
  if (hasUntracked) return "hold-untracked";
  if (merged || hasAnyPr) return "safe";
  return "review";
}

function checkRowInvariants(scenario, spec, row) {
  if (!row) {
    recordFailure("P6 structural-and-readonly-safety", `${scenario}: missing output row for ${spec.label} (${spec.wtPath})`);
    return;
  }

  const want = expectedBucket(spec);
  if (want === "hold-untracked" && row.bucket !== want) {
    recordFailure("P7 hold-untracked-files", `${scenario} / ${spec.label}: untracked files got bucket=${row.bucket}`);
    return;
  }
  if (spec.hasWip && row.bucket !== "hold-wip") {
    recordFailure("P1 hold-wip-dominates", `${scenario} / ${spec.label}: dirty=${row.dirty}, expected hold-wip, got ${row.bucket}`);
  }
  if (!spec.hasWip && spec.hasOpenOrDraftPr && row.bucket !== "hold-open-pr") {
    recordFailure("P2 hold-open-pr-dominates", `${scenario} / ${spec.label}: pr=${row.pr}, expected hold-open-pr, got ${row.bucket}`);
  }
  if (!spec.hasWip && !spec.hasOpenOrDraftPr && spec.hasRecentSession && row.bucket !== "verify-recent-chat") {
    recordFailure(
      "P3 verify-recent-chat-detects-sessions",
      `${scenario} / ${spec.label}: active session (${spec.sessionDesc}) produced LAST_CHAT=${row.lastChat}, bucket=${row.bucket}, expected verify-recent-chat`,
    );
  }
  if (!spec.hasWip && !spec.hasOpenOrDraftPr && !spec.hasRecentSession && spec.prefixTrap && row.bucket === "verify-recent-chat") {
    recordFailure(
      "P4 no-prefix-bleed",
      `${scenario} / ${spec.label}: sibling path with shared prefix bled into LAST_CHAT=${row.lastChat}, bucket=${row.bucket}`,
    );
  }
  if (!spec.merged && !spec.hasAnyPr && row.bucket === "safe") {
    recordFailure("P5 unmerged-without-pr-never-safe", `${scenario} / ${spec.label}: unmerged with no PR got bucket=safe`);
  }
  const alreadyCaptured =
    (spec.hasWip && row.bucket !== "hold-wip") ||
    (!spec.hasWip && spec.hasOpenOrDraftPr && row.bucket !== "hold-open-pr") ||
    (!spec.hasWip && !spec.hasOpenOrDraftPr && spec.hasRecentSession && row.bucket !== "verify-recent-chat") ||
    (!spec.hasWip && !spec.hasOpenOrDraftPr && !spec.hasRecentSession && spec.prefixTrap && row.bucket === "verify-recent-chat") ||
    (!spec.merged && !spec.hasAnyPr && row.bucket === "safe");
  if (row.bucket !== want && !alreadyCaptured) {
    recordFailure("P6 structural-and-readonly-safety", `${scenario} / ${spec.label}: expected bucket=${want}, got ${row.bucket}`);
  }
}

async function runPool(tasks, limit) {
  let idx = 0;
  async function worker() {
    while (idx < tasks.length) {
      const current = idx++;
      await tasks[current]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
}

const startedAt = Date.now();
const workRoot = realpathSync.native(mkdtempSync(join(tmpdir(), "verify-worktree-audit-")));

try {
  const stubDir = join(workRoot, "stubs");
  const { ghSupported } = createForgeStubs(stubDir);
  if (!ghSupported) {
    recordFailure("P6 structural-and-readonly-safety", "could not initialize gh test stub (missing csc.exe on Windows)");
  }

  // Sync parity check between copilot/scripts/worktree-audit.mjs and generated pstack/ copy.
  if (resolve(target) === resolve(DEFAULT_TARGET) && existsSync(PLUGIN_TARGET)) {
    const srcBytes = readFileSync(DEFAULT_TARGET);
    const dstBytes = readFileSync(PLUGIN_TARGET);
    if (!srcBytes.equals(dstBytes)) {
      recordFailure("P6 structural-and-readonly-safety", "copilot/scripts/worktree-audit.mjs differs from pstack/skills/poteto-mode/scripts/worktree-audit.mjs (run node scripts/sync.mjs)");
    }
  }

  const tasks = [];

  // Phase 1A: Exhaustive state matrix on Azure DevOps remote.
  tasks.push(async () => {
    const phaseDir = join(workRoot, "matrix-ado");
    const copilotHome = join(phaseDir, "copilot-home");
    mkdirSync(copilotHome, { recursive: true });
    const { mainDir } = await initRepoWithOrigin(phaseDir, "ado", "ado");
    await git(mainDir, "config", "status.showUntrackedFiles", "no");

    const cases = [
      { label: "clean-merged", dir: "wt-clean-merged", branch: "b-clean-merged", merged: true, dirtyMode: "clean", prs: [], session: "none" },
      { label: "scratch-merged", dir: "wt-scratch-merged", branch: "b-scratch-merged", merged: true, dirtyMode: "scratch", prs: [], session: "none" },
      {
        label: "wip-unstaged-dominates",
        dir: "wt-wip-unstaged",
        branch: "b-wip-unstaged",
        merged: true,
        dirtyMode: "unstaged",
        prs: [{ pullRequestId: 100, status: "active", isDraft: false, sourceRefName: "refs/heads/b-wip-unstaged" }],
        session: "ws-recent",
      },
      { label: "wip-staged", dir: "wt-wip-staged", branch: "b-wip-staged", merged: false, aheadCommits: 1, dirtyMode: "staged", prs: [], session: "none" },
      {
        label: "wip-deleted",
        dir: "wt-wip-deleted",
        branch: "b-wip-deleted",
        merged: true,
        dirtyMode: "deleted",
        prs: [{ pullRequestId: 101, status: "completed", isDraft: false, sourceRefName: "refs/heads/b-wip-deleted" }],
        session: "none",
      },
      { label: "wip-mixed", dir: "wt-wip-mixed", branch: "b-wip-mixed", merged: true, dirtyMode: "mixed", prs: [], session: "none" },
      {
        label: "ado-open-pr",
        dir: "wt-ado-open",
        branch: "b-ado-open",
        merged: false,
        aheadCommits: 1,
        dirtyMode: "clean",
        prs: [{ pullRequestId: 102, status: "active", isDraft: false, sourceRefName: "refs/heads/b-ado-open" }],
        session: "none",
      },
      {
        label: "ado-draft-pr",
        dir: "wt-ado-draft",
        branch: "b-ado-draft",
        merged: false,
        aheadCommits: 1,
        dirtyMode: "clean",
        prs: [{ pullRequestId: 103, status: "active", isDraft: true, sourceRefName: "refs/heads/b-ado-draft" }],
        session: "none",
      },
      {
        label: "scratch-open-pr",
        dir: "wt-scratch-open",
        branch: "b-scratch-open",
        merged: true,
        dirtyMode: "scratch",
        prs: [{ pullRequestId: 104, status: "active", isDraft: false, sourceRefName: "refs/heads/b-scratch-open" }],
        session: "none",
      },
      {
        label: "multi-pr-open-ranks-first",
        dir: "wt-multi-pr",
        branch: "b-multi-pr",
        merged: true,
        dirtyMode: "clean",
        prs: [
          { pullRequestId: 107, status: "completed", isDraft: false, sourceRefName: "refs/heads/b-multi-pr" },
          { pullRequestId: 106, status: "abandoned", isDraft: false, sourceRefName: "refs/heads/b-multi-pr" },
          { pullRequestId: 105, status: "active", isDraft: false, sourceRefName: "refs/heads/b-multi-pr" },
        ],
        session: "none",
      },
      {
        label: "closed-pr-newest-number",
        dir: "wt-closed-pr",
        branch: "b-closed-pr",
        merged: true,
        dirtyMode: "clean",
        prs: [
          { pullRequestId: 108, status: "completed", isDraft: false, sourceRefName: "refs/heads/b-closed-pr" },
          { pullRequestId: 109, status: "completed", isDraft: false, sourceRefName: "refs/heads/b-closed-pr" },
        ],
        session: "none",
      },
      { label: "ws-recent-plain", dir: "wt-ws-recent", branch: "b-ws-recent", merged: true, dirtyMode: "clean", prs: [], session: "ws-recent" },
      { label: "ws-recent-quoted-yaml", dir: "wt-ws-quoted", branch: "b-ws-quoted", merged: true, dirtyMode: "clean", prs: [], session: "ws-quoted" },
      { label: "ws-stale-5d", dir: "wt-ws-stale", branch: "b-ws-stale", merged: true, dirtyMode: "clean", prs: [], session: "ws-stale-5d" },
      { label: "events-recent-fwd", dir: "wt-ev-fwd", branch: "b-ev-fwd", merged: true, dirtyMode: "clean", prs: [], session: "events-fwd" },
      { label: "ws-stale-events-recent-fwd", dir: "wt-ws-stale-ev-fwd", branch: "b-ws-stale-ev-fwd", merged: true, dirtyMode: "clean", prs: [], session: "ws-stale-events-fwd" },
      { label: "events-recent-json-escaped", dir: "wt-ev-json", branch: "b-ev-json", merged: true, dirtyMode: "clean", prs: [], session: "events-json" },
      { label: "events-cutoff-46d", dir: "wt-ev-46d", branch: "b-ev-46d", merged: true, dirtyMode: "clean", prs: [], session: "events-46d" },
      { label: "prefix-victim", dir: "wt-prefix", branch: "b-prefix", merged: true, dirtyMode: "clean", prs: [], session: "none", prefixTrap: true },
      { label: "prefix-sibling-active", dir: "wt-prefix-sibling", branch: "b-prefix-sibling", merged: true, dirtyMode: "clean", prs: [], session: "events-fwd" },
      { label: "unmerged-no-pr", dir: "wt-unmerged", branch: "b-unmerged", merged: false, aheadCommits: 1, dirtyMode: "clean", prs: [], session: "none" },
      { label: "detached-unmerged", dir: "wt-det-unmerged", detached: true, merged: false, aheadCommits: 1, dirtyMode: "clean", prs: [], session: "none" },
      { label: "detached-merged", dir: "wt-det-merged", detached: true, merged: true, dirtyMode: "clean", prs: [], session: "none" },
      { label: "space-in-path", dir: "wt space name", branch: "b-space", merged: true, dirtyMode: "clean", prs: [], session: "ws-recent", extraBytes: 8192 },
    ];

    const azPrs = [];
    const specs = [];
    let sessIdx = 0;

    for (const c of cases) {
      const wtPath = join(phaseDir, c.dir);
      await addWorktree(mainDir, wtPath, c.branch, {
        aheadCommits: c.aheadCommits ?? 0,
        detached: Boolean(c.detached),
        dirtyMode: c.dirtyMode,
        extraBytes: c.extraBytes ?? 0,
      });
      azPrs.push(...c.prs);

      const sId = `sess-${++sessIdx}`;
      if (c.session === "ws-recent") {
        writeSession(copilotHome, sId, { workspaceCwd: wtPath, ageDays: 1 });
      } else if (c.session === "ws-quoted") {
        writeSession(copilotHome, sId, { workspaceCwd: wtPath, workspaceQuoted: true, ageDays: 1 });
      } else if (c.session === "ws-stale-5d") {
        writeSession(copilotHome, sId, { workspaceCwd: wtPath, ageDays: 5 });
      } else if (c.session === "events-fwd") {
        const fwd = wtPath.replace(/\\/g, "/");
        writeSession(copilotHome, sId, {
          workspaceCwd: mainDir,
          workspaceAgeDays: 10,
          eventsAgeDays: 1,
          eventsLines: [JSON.stringify({ type: "session.start", data: { cwd: fwd } })],
        });
      } else if (c.session === "ws-stale-events-fwd") {
        writeSession(copilotHome, `${sId}-old`, { workspaceCwd: wtPath, ageDays: 10 });
        const fwd = wtPath.replace(/\\/g, "/");
        writeSession(copilotHome, `${sId}-new`, {
          workspaceCwd: mainDir,
          workspaceAgeDays: 10,
          eventsAgeDays: 1,
          eventsLines: [JSON.stringify({ type: "session.start", data: { cwd: fwd } })],
        });
      } else if (c.session === "events-json") {
        // Exact JSON serialization emitted by Copilot CLI on Windows (`"cwd":"C:\\..."`).
        writeSession(copilotHome, sId, {
          workspaceCwd: mainDir,
          workspaceAgeDays: 10,
          eventsAgeDays: 1,
          eventsLines: [JSON.stringify({ type: "session.start", data: { context: { cwd: wtPath } } })],
        });
      } else if (c.session === "events-46d") {
        const fwd = wtPath.replace(/\\/g, "/");
        writeSession(copilotHome, sId, {
          workspaceCwd: mainDir,
          workspaceAgeDays: 46,
          eventsAgeDays: 46,
          eventsLines: [JSON.stringify({ type: "session.start", data: { cwd: fwd } })],
        });
      }

      specs.push({
        label: c.label,
        wtPath,
        hasWip: ["unstaged", "staged", "deleted", "mixed"].includes(c.dirtyMode),
        hasUntracked: c.dirtyMode === "scratch",
        hasOpenOrDraftPr: c.prs.some((p) => p.status === "active"),
        hasRecentSession: ["ws-recent", "ws-quoted", "events-fwd", "ws-stale-events-fwd", "events-json"].includes(c.session),
        sessionDesc: c.session,
        merged: c.merged,
        hasAnyPr: c.prs.length > 0,
        prefixTrap: Boolean(c.prefixTrap),
      });
    }

    const azJsonPath = join(phaseDir, "az-prs.json");
    writeFileSync(azJsonPath, JSON.stringify(azPrs), "utf8");

    const beforeTree = snapshotTree(phaseDir);
    const rows = await runAudit({ repoDir: mainDir, copilotHome, stubDir, azJsonPath });
    const afterTree = snapshotTree(phaseDir);

    if (!snapshotsEqual(beforeTree, afterTree)) {
      recordFailure("P6 structural-and-readonly-safety", "matrix-ado: worktree-audit.mjs modified working files or mtimes during audit");
    }
    const byWt = indexRows(rows);
    if (byWt.has(normKey(mainDir))) {
      recordFailure("P6 structural-and-readonly-safety", "matrix-ado: main worktree appeared in candidate output");
    }
    for (let i = 1; i < rows.length; i++) {
      if (parseSize(rows[i - 1].size) < parseSize(rows[i].size)) {
        recordFailure("P6 structural-and-readonly-safety", `matrix-ado: rows not sorted descending (${rows[i - 1].size} before ${rows[i].size})`);
        break;
      }
    }
    for (const spec of specs) {
      checkRowInvariants("matrix-ado", spec, byWt.get(normKey(spec.wtPath)));
    }
  });

  // Phase 1B: GitHub remote + custom `-b origin/release` branch verification.
  if (ghSupported) {
    tasks.push(async () => {
      const phaseDir = join(workRoot, "matrix-gh");
      const copilotHome = join(phaseDir, "copilot-home");
      mkdirSync(copilotHome, { recursive: true });
      const { mainDir } = await initRepoWithOrigin(phaseDir, "gh", "github");

      await git(mainDir, "checkout", "-b", "release");
      await commit(mainDir, "release-commit", { "release.txt": "r1\n" });
      await git(mainDir, "push", "-u", "origin", "release");
      await git(mainDir, "checkout", "main");

      const ghCases = [
        {
          label: "gh-open-pr",
          dir: "wt-gh-open",
          branch: "f-gh-open",
          baseRef: "origin/release",
          aheadCommits: 1,
          mergedToRelease: false,
          prs: [{ number: 201, state: "OPEN", headRefName: "f-gh-open" }],
        },
        {
          label: "gh-multi-pr-open-wins",
          dir: "wt-gh-multi",
          branch: "f-gh-multi",
          baseRef: "origin/release",
          mergedToRelease: true,
          prs: [
            { number: 204, state: "MERGED", headRefName: "f-gh-multi" },
            { number: 203, state: "CLOSED", headRefName: "f-gh-multi" },
            { number: 202, state: "OPEN", headRefName: "f-gh-multi" },
          ],
        },
        {
          label: "gh-closed-pr",
          dir: "wt-gh-closed",
          branch: "f-gh-closed",
          baseRef: "origin/release",
          aheadCommits: 1,
          mergedToRelease: false,
          prs: [{ number: 205, state: "CLOSED", headRefName: "f-gh-closed" }],
        },
        {
          label: "gh-release-only",
          dir: "wt-gh-rel-only",
          branch: "f-gh-rel-only",
          baseRef: "origin/release",
          mergedToRelease: true,
          prs: [],
        },
      ];

      const ghPrs = [];
      const specs = [];
      for (const c of ghCases) {
        const wtPath = join(phaseDir, c.dir);
        await addWorktree(mainDir, wtPath, c.branch, { baseRef: c.baseRef, aheadCommits: c.aheadCommits ?? 0 });
        ghPrs.push(...c.prs);
        specs.push({
          label: c.label,
          wtPath,
          hasWip: false,
          hasOpenOrDraftPr: c.prs.some((p) => p.state === "OPEN"),
          hasRecentSession: false,
          sessionDesc: "none",
          merged: c.mergedToRelease,
          hasAnyPr: c.prs.length > 0,
          prefixTrap: false,
        });
      }

      const ghJsonPath = join(phaseDir, "gh-prs.json");
      writeFileSync(ghJsonPath, JSON.stringify(ghPrs), "utf8");

      const withReleaseBase = indexRows(await runAudit({ repoDir: mainDir, copilotHome, stubDir, ghJsonPath, baseArg: "origin/release" }));
      for (const spec of specs) {
        checkRowInvariants("matrix-gh (-b origin/release)", spec, withReleaseBase.get(normKey(spec.wtPath)));
      }

      const withDefaultBase = indexRows(await runAudit({ repoDir: mainDir, copilotHome, stubDir, ghJsonPath }));
      const relOnlyRow = withDefaultBase.get(normKey(join(phaseDir, "wt-gh-rel-only")));
      if (!relOnlyRow || relOnlyRow.merged !== "no" || relOnlyRow.bucket !== "review") {
        recordFailure(
          "P5 unmerged-without-pr-never-safe",
          `matrix-gh (default main base): release-only branch expected merged=no/bucket=review, got merged=${relOnlyRow?.merged}/bucket=${relOnlyRow?.bucket}`,
        );
      }
      const mergedPath = join(phaseDir, "wt-missing-pr-state");
      await addWorktree(mainDir, mergedPath, "merged-without-provider", { baseRef: "main" });
      for (const reason of ["unavailable", "unknown host"]) {
        if (reason === "unknown host") await git(mainDir, "remote", "set-url", "origin", "ssh://git@code.example.invalid/team/repo.git");
        const found = indexRows(await runAudit({ repoDir: mainDir, copilotHome, stubDir, ghJsonPath: reason === "unknown host" ? ghJsonPath : "", baseArg: "main" }));
        const row = found.get(normKey(mergedPath));
        if (row?.pr !== "?" || row?.bucket !== "review") {
          recordFailure("P6 structural-and-readonly-safety", `${reason}: clean merged worktree with unknown PR state got ${row?.pr}/${row?.bucket}, expected ?/review`);
        }
      }
    });
  }

  // Phase 2: Seeded property-based randomized trials.
  const rng = makeRng(seed);
  const dirtyModes = ["clean", "scratch", "unstaged", "staged", "deleted", "mixed"];
  const sessionModes = ["none", "ws-recent", "ws-stale", "events-fwd", "events-json"];

  for (let t = 0; t < trials; t++) {
    const forge = ghSupported && rng.bool(0.5) ? "github" : "ado";
    const worktreePlans = [];
    let prNum = 10;

    for (let w = 0; w < 6; w++) {
      const suffix = rng.pick([`wt-${w}`, `wt-${w}-child`, `Wt ${w} Mixed`]);
      const branch = `feature/t${t}-w${w}-${rng.int(999)}`;
      const detached = rng.bool(0.15);
      const aheadCommits = rng.bool(0.5) ? 1 : 0;
      const dirtyMode = rng.pick(dirtyModes);
      const sessionMode = rng.pick(sessionModes);
      const ageDays = sessionMode === "ws-stale" ? 5 + rng.int(10) : rng.int(4);

      const prPlans = [];
      if (!detached) {
        const prCount = rng.int(4);
        for (let p = 0; p < prCount; p++) {
          const num = prNum++;
          if (forge === "ado") {
            const kind = rng.pick(["active", "draft", "completed", "abandoned"]);
            prPlans.push({ kind, num });
          } else {
            const state = rng.pick(["OPEN", "MERGED", "CLOSED"]);
            prPlans.push({ state, num });
          }
        }
      }
      worktreePlans.push({ w, suffix, branch, detached, aheadCommits, dirtyMode, sessionMode, ageDays, prPlans });
    }
    const shuffleSeed = rng.int(0x7fffffff);

    tasks.push(async () => {
      const trialDir = join(workRoot, `trial-${t}`);
      const copilotHome = join(trialDir, "copilot-home");
      mkdirSync(copilotHome, { recursive: true });
      const { mainDir } = await initRepoWithOrigin(trialDir, `r${t}`, forge);

      const prs = [];
      const specs = [];

      for (const plan of worktreePlans) {
        const wtPath = join(trialDir, `${plan.suffix}-${plan.w}`);
        await addWorktree(mainDir, wtPath, plan.branch, {
          aheadCommits: plan.aheadCommits,
          detached: plan.detached,
          dirtyMode: plan.dirtyMode,
        });

        let hasOpenOrDraftPr = false;
        const hasAnyPr = plan.prPlans.length > 0;
        for (const p of plan.prPlans) {
          if (forge === "ado") {
            if (p.kind === "active" || p.kind === "draft") hasOpenOrDraftPr = true;
            prs.push({
              pullRequestId: p.num,
              status: p.kind === "draft" ? "active" : p.kind,
              isDraft: p.kind === "draft",
              sourceRefName: `refs/heads/${plan.branch}`,
            });
          } else {
            if (p.state === "OPEN") hasOpenOrDraftPr = true;
            prs.push({ number: p.num, state: p.state, headRefName: plan.branch });
          }
        }

        const sid = `t${t}-s${plan.w}`;
        if (plan.sessionMode === "ws-recent" || plan.sessionMode === "ws-stale") {
          writeSession(copilotHome, sid, { workspaceCwd: wtPath, ageDays: plan.ageDays });
        } else if (plan.sessionMode === "events-fwd") {
          writeSession(copilotHome, sid, {
            workspaceCwd: mainDir,
            workspaceAgeDays: 10,
            eventsAgeDays: plan.ageDays,
            eventsLines: [JSON.stringify({ type: "tool.call", path: wtPath.replace(/\\/g, "/") })],
          });
        } else if (plan.sessionMode === "events-json") {
          writeSession(copilotHome, sid, {
            workspaceCwd: mainDir,
            workspaceAgeDays: 10,
            eventsAgeDays: plan.ageDays,
            eventsLines: [JSON.stringify({ type: "session.start", data: { cwd: wtPath } })],
          });
        }

        specs.push({
          label: `${plan.branch} (${plan.dirtyMode}, ${plan.sessionMode}, ${forge})`,
          wtPath,
          hasWip: ["unstaged", "staged", "deleted", "mixed"].includes(plan.dirtyMode),
          hasUntracked: plan.dirtyMode === "scratch",
          hasOpenOrDraftPr,
          hasRecentSession: ["ws-recent", "events-fwd", "events-json"].includes(plan.sessionMode),
          sessionDesc: plan.sessionMode,
          merged: plan.aheadCommits === 0,
          hasAnyPr,
          prefixTrap: false,
        });
      }

      const shuffledPrs = makeRng(shuffleSeed).shuffle(prs);
      const prJsonPath = join(trialDir, "prs.json");
      writeFileSync(prJsonPath, JSON.stringify(shuffledPrs), "utf8");

      const rows = await runAudit({
        repoDir: mainDir,
        copilotHome,
        stubDir,
        azJsonPath: forge === "ado" ? prJsonPath : "",
        ghJsonPath: forge === "github" ? prJsonPath : "",
      });
      const byWt = indexRows(rows);
      if (byWt.has(normKey(mainDir))) {
        recordFailure("P6 structural-and-readonly-safety", `trial-${t}: main worktree appeared in output`);
      }
      for (const spec of specs) {
        checkRowInvariants(`trial-${t}`, spec, byWt.get(normKey(spec.wtPath)));
      }
    });
  }

  await runPool(tasks, 4);
} finally {
  rmSync(workRoot, { recursive: true, force: true });
}

let totalFailures = 0;
const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(1);
console.log(`verify-worktree-audit: target=${target} trials=${trials} seed=${seed} elapsed=${elapsedSec}s`);
for (const [prop, failures] of results) {
  if (failures.length === 0) {
    console.log(`PASS ${prop}`);
  } else {
    totalFailures += failures.length;
    console.log(`FAIL ${prop} (${failures.length} counterexample${failures.length === 1 ? "" : "s"})`);
    for (const f of failures.slice(0, 5)) {
      console.log(`  - ${f}`);
    }
    if (failures.length > 5) {
      console.log(`  - ... and ${failures.length - 5} more`);
    }
  }
}

process.exit(totalFailures > 0 ? 1 : 0);
