import assert from "node:assert/strict";
import test from "node:test";
import { wordingProblems } from "./sync.mjs";

const problems = (line) => wordingProblems(line, ["pstack:poteto-agent"]).join("\n");

test("one instruction may start only one type of agent", () => {
  // /how and /arena shipped with these two in 0.15.51.
  assert.match(
    problems('Spawn one task subagent with `agent_type: "general-purpose"` and `agent_type: "explore"` (or `"general-purpose"` with no edits).'),
    /more than one agent type/,
  );
  assert.match(problems('Spawn one judge (`agent_type: "explore"`, or `"general-purpose"` with "do not edit files").'), /more than one agent type/);
  assert.equal(problems('Search briefs can use `agent_type: "explore"`; briefs that need MCP servers use `agent_type: "general-purpose"`.'), "");
});

test("agents, tools and models have to exist in Copilot", () => {
  assert.match(problems('Spawn it with `agent_type: "pstack:poteto"`.'), /names agent pstack:poteto,/);
  assert.match(problems("Track the steps with the `todo_write` tool."), /names tool todo_write,/);
  assert.match(problems("Run the judge on `gemini-4-neon-xhigh`."), /names model gemini-4-neon-xhigh,/);
  assert.equal(problems('Start `agent_type: "pstack:poteto-agent"` on `claude-opus-5.5` with the `task` tool.'), "");
});

test("a rewrite that leaves Cursor's wording or broken grammar is rejected", () => {
  assert.match(problems("Spawn one investigator per source, in agent mode because readonly strips MCP access."), /readonly or agent mode/);
  assert.match(problems("the change is explicit, and the the review bot comment is only restating it"), /doubled article/);
  assert.match(problems("Keep a decision log. /loop until done."), /\/loop/);
});

test("alt text may name what the picture shows", () => {
  assert.equal(problems("![Pinned cards reading /how, /tdd, and /loop.](./images/recipes.jpg)"), "");
});
