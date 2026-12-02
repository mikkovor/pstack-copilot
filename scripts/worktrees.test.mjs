import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function createRepo(t) {
  const root = mkdtempSync(join(tmpdir(), "pstack-worktrees-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, "parent");
  git(root, "init", "-b", "main", repo);
  git(repo, "-c", "user.name=Swarm", "-c", "user.email=swarm@example.invalid", "-c", "commit.gpgSign=false", "commit", "--allow-empty", "-m", "base");
  return { root, repo };
}

test("the shipped swarm command gives two writers separate branches without moving the parent", (t) => {
  const skill = readFileSync(new URL("../pstack/skills/swarm/SKILL.md", import.meta.url), "utf8");
  const command = skill.match(/`git (worktree add [^`]+)`/)?.[1];
  assert.ok(command, "swarm must provide an executable worktree example");
  const { root, repo } = createRepo(t);
  const base = git(repo, "rev-parse", "HEAD");
  for (const id of [1, 2]) {
    const path = join(root, `worker ${id}`);
    const branch = `feature/worker-${id}`;
    const values = { "<worker-branch>": branch, "<path>": path, "<base-branch>": "main" };
    git(repo, ...command.split(" ").map((arg) => values[arg] ?? arg));
    assert.equal(git(path, "branch", "--show-current"), branch);
    assert.equal(git(path, "rev-parse", "HEAD"), base);
  }
  assert.equal(git(repo, "branch", "--show-current"), "main");
});

test("the cleanup command refuses a file created after the audit but removes a clean checkout", (t) => {
  const playbook = readFileSync(new URL("../pstack/skills/poteto-mode/playbooks/worktree-cleanup.md", import.meta.url), "utf8");
  const command = playbook.match(/`git (worktree remove [^`]+)`/)?.[1];
  assert.ok(command, "cleanup must provide a worktree removal command");
  const { root, repo } = createRepo(t);
  const path = join(root, "finished worker");
  git(repo, "worktree", "add", "-b", "feature/finished", path, "main");
  const remove = () => git(repo, ...command.split(" ").map((arg) => arg === "<path>" ? path : arg));
  const file = join(path, "new-feature.mjs");
  writeFileSync(file, "export const work = 1;\n");
  assert.throws(remove);
  assert.equal(readFileSync(file, "utf8"), "export const work = 1;\n");
  unlinkSync(file);
  remove();
  assert.equal(existsSync(path), false);
});
