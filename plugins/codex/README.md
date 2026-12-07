# @mcpbox/mcpbox-codex

Use `npx -y @mcpbox/mcpbox setup` to choose the installation scope and configure this client.

Run `npx -y @mcpbox/mcpbox-codex init` in your project to install the managed Daruma policy in
`AGENTS.md`, register the MCPBox HTTP server in `~/.codex/config.toml`, and
configure session hooks in `~/.codex/hooks.json`. Set `CODEX_HOME` to use a
different Codex directory. The hook scripts live in `~/.agents/mcpbox/harness`
so they can run after the installer exits.

| Command | Effect |
| --- | --- |
| `init [--dir DIR]` | Install policy, MCP configuration, hooks and the user routing skill. |
| `uninit [--dir DIR]` | Remove the managed policy, MCP and hook registrations, the entire Codex `skills/mcpbox` directory, and legacy `mcpbox-*.md` prompts. |
| `policy [--dir DIR]` | Install or refresh the project policy alone. |
| `skill` | Install the routing skill for use across projects. |
| `skill-retire` | Retire a duplicate managed routing skill after installing the plugin. Report backups and retained files. |
| `doctor [--dir DIR] [--json]` | Check the policy, MCP configuration and hooks from the CLI setup or an enabled plugin. Exit with status 1 if setup is incomplete. |

The packed plugin includes twelve command skills and the routing skill. To install the plugin with Git marketplace updates, run the following commands.

```sh
codex plugin marketplace add https://github.com/tupical/mcpbox-plugin.git
codex plugin add mcpbox@mcpbox
```

The installer passes `--project-config` on init and uninit for a repository-local
`.codex/config.toml`. For a marketplace installation, `init --plugin` uses
the plugin’s hooks and routing skill. During scope moves, `uninit --keep-shared`
preserves user skills, prompts and hook registrations.
