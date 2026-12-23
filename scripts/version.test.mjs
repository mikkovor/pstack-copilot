import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { versionProblem } from "./sync.mjs";

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function commitPlugin(repo, version, content, ...options) {
  mkdirSync(join(repo, "pstack"), { recursive: true });
  writeFileSync(join(repo, "pstack", "plugin.json"), JSON.stringify({ version }));
  writeFileSync(join(repo, "pstack", "README.md"), content);
  git(repo, "add", "-A");
  git(repo, "-c", "user.name=Release", "-c", "user.email=release@example.invalid", "-c", "commit.gpgSign=false", "commit", "-m", version, ...options);
}

// Stands in for the repository on GitHub, with one version of the plugin on main.
function publishPlugin(t, version) {
  const root = mkdtempSync(join(tmpdir(), "pstack-version-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const published = join(root, "published");
  git(root, "init", "-b", "main", published);
  git(published, "config", "uploadpack.allowAnySHA1InWant", "true"); // GitHub also serves commits that a force push removed.
  commitPlugin(published, version, "released");
  return { root, published };
}

test("changed content needs a higher version without a label", (t) => {
  const { root, published } = publishPlugin(t, "1.0.9");
  const clone = join(root, "clone");
  git(root, "clone", published, clone);
  writeFileSync(join(clone, "pstack", "README.md"), "changed");

  for (const version of ["1.0.9", "1.0.9-rc.1", "1.0.9+build.2", "1.1.0-rc.1"]) assert.ok(versionProblem(version, clone), `${version} must be rejected`);
  for (const version of ["1.0.10", "1.1.0"]) assert.equal(versionProblem(version, clone), undefined);
});

test("a push to main is compared with the commit before it", (t) => {
  const workflow = readFileSync(new URL("../.github/workflows/checks.yml", import.meta.url), "utf8");
  const command = workflow.match(/run: git (fetch .*)/)?.[1];
  assert.ok(command, "the checks workflow must fetch the commit before the push");
  const { root, published } = publishPlugin(t, "1.0.0");
  const before = git(published, "rev-parse", "HEAD");
  // Like a force push, so that a new clone doesn't even contain the commit before it.
  commitPlugin(published, "1.0.0", "changed", "--amend");
  const runner = join(root, "runner");
  git(root, "clone", "--no-local", published, runner);
  assert.equal(versionProblem("1.0.0", runner), undefined, "without the workflow's command, the commit is compared with itself");

  git(runner, ...command.replace("${{ github.event.before }}", before).split(" "));

  assert.match(versionProblem("1.0.0", runner) ?? "", /differs from version 1\.0\.0/);
});
