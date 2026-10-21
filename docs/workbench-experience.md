# Workbench experience

Implemented on 2026-10-20 for the independent npm application. This iteration
addresses the product flow around Pi, while retaining the native SDK, files,
extension loading, and JSONL history as the execution and persistence contracts.

## Reference patterns and scope

The reference review used the local DSH sources in
`/mnt/data/demo/deepseek-harness`: the sidebar root, general settings panel,
workspace actions, and pin/archive session actions. The useful patterns are a
stable navigation rail, workspace-scoped history, independent settings, and
reversible session organization.

Official product references informed the interaction model:

- [OpenAI app features](https://learn.chatgpt.com/docs/features): projects,
  pinned/recent work, file context, and focused conversation navigation.
- [Codex remote engineering workflow](https://developers.openai.com/blog/mastering-codex-remote-for-engineering):
  host-owned work that can be reopened from another device, steering, and
  follow-up prompts.
- [Claude customization directory](https://support.claude.com/en/articles/14328846-browse-skills-connectors-and-plugins-in-one-directory):
  a dedicated place for inspecting and managing customization.
- [Claude Cowork projects](https://support.claude.com/en/articles/14116274-organize-your-tasks-with-projects-in-claude-cowork):
  folder-based work, instructions, and recoverable organization.

These are interaction references, not a claim of feature parity with their
cloud services or proprietary runtimes.

## Delivered flows

| Area | Behavior |
| --- | --- |
| Navigation | New conversation, global search, projects, customization, running sessions, and settings have stable destinations. The desktop sidebar collapses to a rail; mobile uses a drawer. |
| New work | Opening a new conversation creates a draft. Model and thinking selections are available before the first message. The worker starts when a message is sent, history is explicitly continued, or a native OAuth flow needs it. |
| History | Sessions group into pinned/today/yesterday/week/older sections. Scope switches between the current project and all projects. A session menu provides native rename and reversible pin/archive actions. |
| Continuity | Native history is previewed without an Agent. Continuing opens the same JSONL. A saved model/thinking choice is visible before continuation. Live UI-owned workers remain available in Running. |
| Drafts | Each host/workspace/session has an independent draft. Text survives a tab reload through sessionStorage. Images stay in memory across navigation and are not stored in sessionStorage. A successful background submission clears only its original draft. |
| Composer | Searchable model picker, favorite models, per-session thinking, Skill/native-command suggestions, attachment menu, drag/drop and image paste, native steering/follow-up queue, and jump to latest message. |
| Context | Project files, extension tasks/capabilities, and native branches share an inspector. A file preview can insert its host-relative path into the composer. This is a textual reference for native tools to read. |
| Customization | Skills and instruction management are a dedicated page. Existing revisions, backups, trust/precedence labels, source filters, preview, and unsaved-edit protection are retained. Enabled Skills can be inserted into the current draft. |
| Settings | Separate categories for appearance/input, model/default authentication, extensions/runtime, devices, and archives. Reading settings and saving an API key do not initialize an Agent. |
| Appearance | Neutral light/dark/system themes, content density, conversation text size, and send-key preference. No green application theme. |

Keyboard shortcuts use Cmd on macOS and Ctrl elsewhere: K for search, N for a new
conversation, comma for settings, and B for the sidebar. The send-key preference
supports Enter or Cmd/Ctrl+Enter. IME composition does not send a message.

## Persistence and native ownership

`Configuration` uses native `SettingsManager` and `ModelRuntime`. A pre-session
catalog read disables provider network refresh and does not execute extensions or
refresh OAuth. It returns sanitized model/provider metadata without credentials.
File-defined model providers are visible before startup; extension-defined
models/providers become authoritative after that extension loads in a worker.
Provider availability before startup is a configuration hint, not a connectivity
check.

Saving defaults is an explicit administrator action and writes native global
settings. Selecting a model or thinking level for a conversation uses
`persist: false`; it records session state without replacing shared defaults.
History rename appends native session metadata. Renaming inactive history checks
its modification time; active UI histories use their worker's native manager.

Pins, archives, favorite models, appearance, and input preferences live in the
private WebUI state directory. Archiving does not rewrite, move, or delete the
native history. Restoring an archive restores its visibility. Other paired
devices read these host preferences when they reconnect.

Draft text lives only in the current browser tab's sessionStorage, namespaced by
host identity. It can contain project text and should be treated as local browser
data. Image data is intentionally excluded. Reloading loses unsent image
attachments. Clearing browser storage loses drafts. Preferences and drafts are
not added to Pi's model context.

## Remaining product work

The following gaps remain explicit:

1. No integrated Git change review, patch application, commit/worktree management,
   or sandbox lifecycle. The file inspector currently reads files and inserts
   references.
2. No connector/extension marketplace or automatic npm installation UI. Native
   installed extensions and configured MCP services load through Pi; arbitrary
   terminal UI needs a web presentation adapter.
3. No scheduler, cloud handoff, durable background service supervisor, durable
   event replay, or resumption of a running tool after host restart. A live host
   retains its UI workers; native history survives host shutdown.
4. No simultaneous writing from a running CLI and UI, and no live CLI attachment.
   The two applications share native files and take turns continuing a session.
5. Cross-device preference changes refresh on reconnect; this iteration does not
   provide preference/draft collaboration or browser Back/Forward navigation
   between every internal destination.

The next substantial product slice should be native project change review: show
the working-tree diff, let the user inspect individual files, and provide an
explicit apply/revert boundary. It should not be simulated by a decorative Git
panel. Extension-specific rich task UI can follow through typed adapters.

Verification evidence is maintained in [verification.md](verification.md).
