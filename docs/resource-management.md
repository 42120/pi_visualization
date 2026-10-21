# Native workspace and resource management

The browser workbench uses the cwd selected on the host. Startup defaults to the
directory where `pi-webui` was launched, or the explicit positional directory.
The user's existing URL workspace/session restoration continues to take precedence
when that directory remains inside the host's allowed roots. No Agent starts just
to list history, inspect resources, or open an instruction file.

The **自定义** sidebar destination is available to administrator devices. Model
configuration is in **设置 → 模型与认证**. Both use the same native Pi directory as
the CLI; browser-only device state and backups live in the WebUI state directory.

## Sources and native behavior

| Location | Discovery and effect |
| --- | --- |
| `~/.pi/agent` | Native user configuration, history, extensions and resource folders. `PI_CODING_AGENT_DIR` / `--agent-dir` changes this location. |
| `~/.pi/agent/skills` | Native user Skills. |
| `~/.agents/skills` | Native shared user Skills, automatically loaded by Pi 1.3. |
| `~/.agent/skills` | Optional compatibility source supplied by this host. Missing directories are listed without being created. |
| `<cwd>/.pi/skills` | Native project Skills, gated by project trust. |
| `<cwd>/.agents/skills` and ancestor `.agents/skills` | Native inherited project Skills, gated by project trust. |
| Native settings `skills` paths | Existing local configured paths are indexed without resolving packages or running extensions. |
| Current session package resources | Reported by the native loader after session startup; displayed read-only. |

The resource catalog uses the official `loadSkills` parser. It includes parse
diagnostics and allows malformed Skill Markdown to be repaired when its path
belongs to a managed source. New Skills create a folder with a native `SKILL.md`
template. Enabling/disabling writes exact absolute `+path` / `-path` entries with
the official `SettingsManager` at the user or project scope, retaining unrelated
settings. Disabling registration preserves the Skill's files and supporting assets.
Compatibility Skills are recomputed on each native reload, with native names taking
precedence on collisions. No package install or removal is triggered by browsing.

Pi's context-file priority is preserved: `AGENTS.override.md`, `AGENTS.md`,
`AGENTS.MD`, `CLAUDE.md`, then `CLAUDE.MD` for each directory. User instructions
and applicable ancestor files are indexed. The actual session loader reports which
paths were loaded; discovery alone is not presented as proof of active loading.

For `SYSTEM.md` and `APPEND_SYSTEM.md`, the trusted project's `.pi` file takes
precedence over the corresponding user file in `~/.pi/agent`. A project-root
`SYSTEM.md`, or instructions under `~/.agents` / `~/.agent`, are reference files;
they apply when an AGENTS file or extension reads them. The UI does not silently
inject these files into the native system prompt. Lowercase variants already
present on disk are manageable, but are not relabeled as native automatic sources.

## Editing and recovery

The editor supports source editing, Markdown preview, new instruction files,
Skill registration switches, search and source filters. Existing missing canonical
instruction paths can be created by saving. Unsaved edits are guarded when changing
files/tabs or leaving the customization page. Mobile navigation switches
between the resource list and document detail.

Reads return a SHA-256 content revision (`missing` for an absent file). Every save
or restore requires that revision; an external editor's change produces
`RESOURCE_CONFLICT` with HTTP 409. Reloading the document lets the user review the
latest content before trying again. Content is limited to 512 KiB of Markdown.

Before overwriting a document or changing native Skill settings, the host stores a
private backup in `<state-dir>/resource-backups`. Backups use mode 0600 and the
directory uses mode 0700. Per-document versions can be listed and restored; a
restore also backs up the current document. Native settings backups are private
host recovery records and are never exposed as arbitrary document versions.
New files use mode 0600; existing file permission bits are retained on atomic save.

Saving affects later sessions. The **重载当前会话** control uses native
`session.reload()` while idle, updating Skills, extensions and instructions for
that runtime. It is disabled without an active session or while a task is running.
The separate CLI process reads changes on its own reload/restart; live linkage is
outside the application's scope.

## API and permissions

All `/api/v1/resources` routes require `admin`, including document reads. Callers
identify a host-opened workspace and catalog-issued resource/source ID; the API
does not accept an arbitrary file path. Only indexed Markdown resources are
readable/editable. Symlinks leaving a declared source, private UI state, package
writes, malformed identifiers, and cross-workspace document IDs are rejected.
Instruction management does not expose authentication or model configuration files.

The browser/Node SDK exposes:

```ts
client.resources.list(workspaceId, runtimeId?);
client.resources.read(workspaceId, resourceId);
client.resources.save(workspaceId, resourceId, content, revision);
client.resources.createSkill(workspaceId, sourceId, name);
client.resources.setEnabled(workspaceId, resourceId, enabled);
client.resources.versions(workspaceId, resourceId);
client.resources.restore(workspaceId, resourceId, versionId, revision);
```

Programmatic `startServer({userResourceDirs: [...]})` can supply alternate shared
user directories, for example in isolated tests. The normal CLI supplies the home
defaults. Pi's native file stores acquire temporary locks even for some reads, so
the host process needs normal filesystem access to its native configuration
directory. Permission failures do not silently switch to a copied configuration.
