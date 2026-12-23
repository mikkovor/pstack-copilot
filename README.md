# pstack for GitHub Copilot CLI

pstack is a port of [Lauren Tan's pstack plugin for Cursor](https://github.com/cursor/plugins/tree/main/pstack). Its main skill, `/pstack:poteto-mode`, picks a playbook for your task: investigating a bug, designing a feature, reviewing a change, or verifying that it works.

## Install and update

Register the GitHub marketplace and install the plugin:

```text
copilot plugin marketplace add mikkovor/pstack-copilot
copilot plugin install pstack@pstack-copilot
```

Start a new Copilot CLI session after installing. To get a newer version, run `copilot plugin update pstack@pstack-copilot` and start a new session. You don't need a local clone. If you previously installed the plugin directly with `mikkovor/pstack-copilot:pstack`, the update command for that installation is `copilot plugin update pstack`.

## First use

1. Run `/pstack:setup-pstack` to choose models and reasoning budgets. It writes `instructions/pstack-models.instructions.md` under `COPILOT_HOME` (by default, `~/.copilot`). Start a new session to use those settings.
2. Give `/pstack:poteto-mode` a goal and a way to tell when it's done. For example: `/pstack:poteto-mode Find out why the export drops the last row, then fix it and add a regression test.`

Use `/pstack:poteto-help` to find a skill, or browse the [guide](pstack/docs/guide/README.md). The `/pstack:` prefix identifies the plugin's skill even when another skill has the same name.

## What changed from Cursor

The port translates Cursor tool calls, agent names, model settings, and file paths when it generates the plugin. Copilot reads the resulting skills and playbooks directly; there's no runtime adapter. pstack's two agents ask Copilot for your personal and repository instruction files, which custom agents don't get by default.

The playbooks start with the repository's own instructions, build scripts, tests, and CI. They don't assume an application language, framework, database, operating system, or code host. A library change should be verified through its public API; a command-line change through its inputs, output, and exit status. A language-specific skill such as TypeScript best practices applies only when that language is in use.

Workers use Git worktrees instead of Cursor cloud agents. The optional worktree-audit helper can read pull requests from GitHub and Azure DevOps; for an unsupported or unavailable host it reports unknown status rather than treating a checkout as safe to remove. The plugin targets Copilot CLI; Git and Node.js are used to build the plugin, not required as the toolchain for projects you use it on.

## Develop locally

From the repository root, preview the package without changing your installed copy:

```text
copilot --plugin-dir pstack
```

For a live development install instead, register the checkout with `copilot plugin marketplace add .` and run `copilot plugin install pstack@pstack-copilot`. New sessions then read from that checkout rather than the published package. An older copy in your personal skills directory can shadow a plugin skill; `node scripts/verify.mjs` reports which copy wins.

## Contribute or update from upstream

The installable [`pstack/`](pstack/) directory is generated. Edit the porting rules in [`scripts/sync.mjs`](scripts/sync.mjs) or the bundled helpers in [`copilot/scripts/`](copilot/scripts/), not the generated files. Use Git and Node.js 24 to regenerate; the final verification command also needs Copilot CLI.

```text
node scripts/sync.mjs
node scripts/sync.mjs --check
node scripts/verify.mjs
```

The generator normally uses the commit recorded in [`UPSTREAM`](UPSTREAM). Run `node scripts/sync.mjs --update` only to advance that pin. If it reports `FAIL edit`, an expected upstream passage changed; update the matching entry in `EDITS`. An `unadapted Cursor/POSIX token`, or an agent, tool, or model that Copilot doesn't have, means new upstream text needs an edit or a porting rule. Commit the source changes and the regenerated package together.

The port has its own version number. It's set in [`.github/plugin/marketplace.json`](.github/plugin/marketplace.json), and `sync.mjs` copies it to `pstack/plugin.json`. Raise it in every release that changes `pstack/`, because Copilot's `/plugin` screen compares it with the installed version to show updates. `--check` fails if the version isn't three plain numbers, such as 1.0.1, if the two files differ, or if `pstack/` differs from `origin/main` without a higher version. After a push to `main`, GitHub Actions compares with the commit before the push instead. The plugin's description names the upstream version that the port is based on.

[GitHub Actions](.github/workflows/checks.yml) runs the checks on Windows, Linux, and macOS for every push and for pull requests from forks. They confirm that the package is up to date and that the generator rejects known bad wording, and they try the version check and the swarm and cleanup commands in temporary Git repositories. A [weekly run](.github/workflows/copilot-cli.yml) installs the latest Copilot CLI and checks that every skill and agent loads. Neither needs a Copilot account. [`azure-pipelines.yml`](azure-pipelines.yml) runs the same commands in Azure Pipelines, but only the GitHub workflow is set up for the version comparison.

## License

pstack is [MIT licensed](LICENSE). The original plugin is by Lauren Tan.
