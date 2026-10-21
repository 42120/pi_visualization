# Project skills

`skills/` is maintained source. `.agents/skills/` contains matching discovery
copies. Keep both in sync instead of maintaining two independent versions.

| Skill | Scope |
| --- | --- |
| [pi-webui-development](pi-webui-development/SKILL.md) | Current npm host, client SDK, browser and integration checks |
| [pi-desktop-code-map](pi-desktop-code-map/SKILL.md) | Retained Electron main/preload/renderer file lookup |
| [pi-desktop-dev](pi-desktop-dev/SKILL.md) | Retained Electron/IPC conventions |
| [pi-desktop-workflow](pi-desktop-workflow/SKILL.md) | Historical Electron development and installer workflow |
| [pi-desktop-change-model](pi-desktop-change-model/SKILL.md) | Changes across the retained Electron/renderer boundary |

The `pi-desktop-*` names and resources remain available for retained code. They
do not describe the active root build. See [AGENTS.md](../AGENTS.md) and the
[current version](../docs/current-version.md) for npm source ownership and commands.

The new npm skill uses standard frontmatter and UI metadata. Older skills retain
their existing routing metadata, with descriptions limited to the legacy target.
