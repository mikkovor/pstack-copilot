#!/usr/bin/env node
// Read-only worktree prune audit for Windows, macOS, and Linux.
// Classifies every git worktree by size, age, merge state, uncommitted work,
// remote/PR state (Azure DevOps via `az` or GitHub via `gh`), and the most
// recent Copilot CLI session that touched it. Never deletes anything.
//
// Usage: node worktree-audit.mjs [-b|--base <ref>] [repo-path]

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const HELP = `Read-only worktree prune audit. Classifies every git worktree by size, merge
state, uncommitted work, remote/PR state, and the most recent Copilot CLI
session that operated in it. Emits a TSV table sorted by size descending with a
suggested bucket. Never deletes anything.

Usage: node worktree-audit.mjs [-b|--base <ref>] [repo-path]
  repo-path defaults to the current git repo.
  -b, --base <ref> sets the ref the MERGED column checks against.
  Without it the base is origin/HEAD, then origin/main, then origin/master.
  PR = ? means the review host is unsupported or could not be queried; verify manually.`;

const args = process.argv.slice(2);
let base = "";
let repoArg = "";

for (let i = 0; i < args.length; i++) {
  const arg = args[i];
  if (arg === "-h" || arg === "--help") {
    console.log(HELP);
    process.exit(0);
  }
  if (arg === "-b" || arg === "--base") {
    if (i + 1 >= args.length) {
      console.error(`error: ${arg} needs a ref`);
      process.exit(2);
    }
    base = args[++i];
    continue;
  }
  if (arg.startsWith("-")) {
    console.error(`error: unknown option: ${arg}`);
    process.exit(2);
  }
  repoArg = arg;
  break;
}

function run(cmd, cmdArgs, options = {}) {
  try {
    return {
      ok: true,
      out: execFileSync(cmd, cmdArgs, {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
        maxBuffer: 1 << 26,
        ...options,
      }).trim(),
    };
  } catch (error) {
    return { ok: false, out: (error.stdout ?? "").toString().trim() };
  }
}

function git(cwd, ...gitArgs) {
  return run("git", ["-C", cwd, ...gitArgs]);
}

function normalizePath(p) {
  const normalized = resolve(p).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function normalizeSessionText(text) {
  // Session files can contain raw paths or JSON/YAML-escaped separators.
  return text.replace(/[\\/]+/g, "/").toLowerCase();
}

function dirSizeBytes(root) {
  let total = 0;
  const stack = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = join(current, entry.name);
      try {
        const st = lstatSync(full);
        if (st.isSymbolicLink()) continue;
        if (st.isDirectory()) stack.push(full);
        else total += st.size;
      } catch {
        continue;
      }
    }
  }
  return total;
}

function formatSize(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  const units = ["K", "M", "G", "T"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)}${units[unit]}`;
}

function loadPrs(repo) {
  const raw = git(repo, "config", "--get", "remote.origin.url").out;
  if (!raw || /^[a-z]:[\\/]/i.test(raw)) return null;
  let url;
  try {
    url = new URL(raw.includes("://") ? raw : raw.replace(/^(?:[^@/:\\]+@)?([^/:\\]+):/, "ssh://$1/"));
  } catch {
    return null;
  }
  if (!["https:", "http:", "ssh:", "git:"].includes(url.protocol)) return null;
  const host = url.hostname.toLowerCase();
  const isGitHub = ["github.com", "ssh.github.com", process.env.GH_HOST?.toLowerCase()].includes(host);
  const isAdo = !isGitHub && (host === "dev.azure.com" || host === "ssh.dev.azure.com" || host.endsWith(".visualstudio.com") || /\/_git\//i.test(url.pathname));
  if (!isGitHub && !isAdo) return null;
  const rankState = (state) => (state === "open" || state === "draft" ? 0 : state === "completed" || state === "merged" ? 1 : 2);
  const sortPrs = (prs) => prs.sort((a, b) => rankState(a.state) - rankState(b.state) || b.number - a.number);

  if (isAdo) {
    const res =
      process.platform === "win32"
        ? run(process.env.ComSpec || "cmd.exe", ["/c", "az", "repos", "pr", "list", "--status", "all", "--top", "1000", "--output", "json"], { cwd: repo })
        : run("az", ["repos", "pr", "list", "--status", "all", "--top", "1000", "--output", "json"], { cwd: repo });
    if (res.ok && res.out) {
      try {
        return sortPrs(
          JSON.parse(res.out).map((pr) => {
            const status = (pr.status ?? "").toLowerCase();
            const state = pr.isDraft && status === "active" ? "draft" : status === "active" ? "open" : status;
            return {
              number: pr.pullRequestId,
              state,
              head: (pr.sourceRefName ?? "").replace(/^refs\/heads\//, ""),
            };
          }),
        );
      } catch {
        return null;
      }
    }
    return null;
  }

  const ghRes = run("gh", ["pr", "list", "--state", "all", "--limit", "1000", "--json", "number,state,headRefName"], { cwd: repo });
  if (ghRes.ok && ghRes.out) {
    try {
      return sortPrs(
        JSON.parse(ghRes.out).map((pr) => ({
          number: pr.number,
          state: (pr.state ?? "").toLowerCase(),
          head: pr.headRefName ?? "",
        })),
      );
    } catch {
      return null;
    }
  }
  return null;
}

function loadCopilotSessions() {
  const copilotHome = process.env.COPILOT_HOME || join(homedir(), ".copilot");
  const stateDir = join(copilotHome, "session-state");
  if (!existsSync(stateDir)) return [];

  const cutoffMs = Date.now() - 45 * 86400 * 1000;
  const sessions = [];
  let dirs;
  try {
    dirs = readdirSync(stateDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return [];
  }

  for (const dir of dirs) {
    const baseDir = join(stateDir, dir.name);
    const workspaceFile = join(baseDir, "workspace.yaml");
    const eventsFile = join(baseDir, "events.jsonl");

    let mtimeMs = 0;
    let workspaceText = "";
    try {
      const st = lstatSync(workspaceFile);
      mtimeMs = Math.max(mtimeMs, st.mtimeMs);
      workspaceText = readFileSync(workspaceFile, "utf8");
    } catch {
      // optional
    }

    let eventsSize = 0;
    try {
      const st = lstatSync(eventsFile);
      mtimeMs = Math.max(mtimeMs, st.mtimeMs);
      eventsSize = st.size;
    } catch {
      // optional
    }

    if (mtimeMs === 0) continue;
    sessions.push({
      mtimeMs,
      workspaceNorm: normalizeSessionText(workspaceText),
      eventsFile: mtimeMs >= cutoffMs && eventsSize > 0 && eventsSize <= 32 * 1024 * 1024 ? eventsFile : null,
    });
  }
  return sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

function containsWorktreePath(text, normWt) {
  let idx = text.indexOf(normWt);
  while (idx !== -1) {
    const next = text[idx + normWt.length];
    if (next === undefined || next === "/" || next === '"' || next === "'" || next === " " || next === "\r" || next === "\n" || next === "\t") {
      return true;
    }
    idx = text.indexOf(normWt, idx + 1);
  }
  return false;
}

function lastChatTimestamp(sessions, wtPath) {
  const needle = normalizeSessionText(normalizePath(wtPath));
  let newest = 0;
  for (const session of sessions) {
    if (session.mtimeMs <= newest) break;
    if (session.workspaceNorm && containsWorktreePath(session.workspaceNorm, needle)) {
      newest = session.mtimeMs;
      break;
    }
  }
  for (const session of sessions) {
    if (session.mtimeMs <= newest) break;
    if (!session.eventsFile) continue;
    try {
      const eventsNorm = normalizeSessionText(readFileSync(session.eventsFile, "utf8"));
      if (containsWorktreePath(eventsNorm, needle)) {
        newest = session.mtimeMs;
        break;
      }
    } catch {
      // optional
    }
  }
  return newest;
}

const repo = repoArg ? resolve(repoArg) : run("git", ["rev-parse", "--show-toplevel"]).out;
if (!repo) {
  console.error("not in a git repo; pass a repo path");
  process.exit(1);
}
if (!git(repo, "rev-parse", "--git-dir").ok) {
  console.error(`error: not a git repo: ${repo}`);
  process.exit(1);
}

const wtList = git(repo, "worktree", "list", "--porcelain").out;
const worktrees = wtList
  .split(/\r?\n/)
  .filter((line) => line.startsWith("worktree "))
  .map((line) => line.slice("worktree ".length));

const mainWt = worktrees[0] ? normalizePath(worktrees[0]) : "";

if (!base) {
  const originHead = git(repo, "symbolic-ref", "--short", "refs/remotes/origin/HEAD").out;
  for (const cand of [originHead, "origin/main", "origin/master"]) {
    if (cand && git(repo, "rev-parse", "--verify", "--quiet", `${cand}^{commit}`).ok) {
      base = cand;
      break;
    }
  }
  if (!base) {
    console.error("error: no base ref (origin/HEAD, origin/main, origin/master all missing); pass -b <ref>");
    process.exit(1);
  }
  console.error(`warn: no -b given; MERGED checks against ${base}`);
}

if (base.startsWith("origin/")) {
  const branchName = base.slice("origin/".length);
  if (!git(repo, "fetch", "origin", `+refs/heads/${branchName}:refs/remotes/${base}`, "--quiet").ok) {
    console.error(`warn: could not fetch ${base}; merged column may be stale`);
  }
}
if (!git(repo, "rev-parse", "--verify", "--quiet", `${base}^{commit}`).ok) {
  console.error(`error: base ref not found: ${base}`);
  process.exit(1);
}

const prs = loadPrs(repo);
const sessions = loadCopilotSessions();
const nowSec = Math.floor(Date.now() / 1000);
const nowMs = Date.now();

const rows = [];
for (const wt of worktrees) {
  if (normalizePath(wt) === mainWt) continue;

  const sizeBytes = dirSizeBytes(wt);
  const size = formatSize(sizeBytes);
  const head = git(wt, "rev-parse", "HEAD").out;
  const headTs = Number(git(wt, "log", "-1", "--format=%ct", "HEAD").out || "0");
  const age = headTs > 0 ? `${Math.floor((nowSec - headTs) / 86400)}d` : "?";

  const merged = head && git(repo, "merge-base", "--is-ancestor", head, base).ok ? "YES" : "no";

  const status = git(wt, "status", "--porcelain", "--untracked-files=all");
  let dirty = status.ok ? "clean" : "unknown";
  if (status.ok && status.out) {
    const lines = status.out.split(/\r?\n/).filter(Boolean);
    const tracked = lines.filter((line) => !line.startsWith("??"));
    dirty = tracked.length > 0 ? `wip:${tracked.length}` : `scratch:${lines.length}`;
  }

  const branch = git(wt, "symbolic-ref", "--quiet", "--short", "HEAD").out;
  let remote = "no-remote";
  if (!branch) {
    remote = "detached";
  } else if (git(wt, "show-ref", "--verify", "--quiet", `refs/remotes/origin/${branch}`).ok) {
    const remoteHead = git(wt, "rev-parse", `origin/${branch}`).out;
    remote = remoteHead === head ? "pushed" : `ahead${git(wt, "rev-list", "--count", `origin/${branch}..HEAD`).out || "?"}`;
  }

  const prMatch = branch ? prs?.find((p) => p.head === branch) : undefined;
  const pr = prMatch ? `#${prMatch.number}/${prMatch.state}` : prs === null ? "?" : "-";

  const lastMs = lastChatTimestamp(sessions, wt);
  const last = lastMs > 0 ? new Date(lastMs).toISOString().slice(0, 10) : "-";
  const recent = lastMs > 0 && Math.floor((nowMs - lastMs) / 86400000) <= 4;

  let bucket;
  if (dirty.startsWith("wip:")) bucket = "hold-wip";
  else if (pr.endsWith("/open") || pr.endsWith("/draft")) bucket = "hold-open-pr";
  else if (recent) bucket = "verify-recent-chat";
  else if (dirty.startsWith("scratch:")) bucket = "hold-untracked";
  else if (dirty === "unknown" || prs === null) bucket = "review";
  else if (merged === "YES" || prMatch) bucket = "safe";
  else bucket = "review";

  rows.push({ sizeBytes, cols: [size, age, merged, dirty, remote, pr, last, bucket, wt] });
}

rows.sort((a, b) => b.sizeBytes - a.sizeBytes);

console.log(`# base: ${base}`);
console.log("SIZE\tAGE\tMERGED\tDIRTY\tREMOTE\tPR\tLAST_CHAT\tBUCKET\tWORKTREE");
for (const row of rows) {
  console.log(row.cols.join("\t"));
}
