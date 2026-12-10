import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdir, readFile, writeFile, stat, symlink} from 'node:fs/promises';
import {join, dirname} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {SessionManager} from '@earendil-works/pi-coding-agent';
import {createWorkbenchClient} from '../packages/sdk/dist/index.js';
import {fixture, ready, waitFor} from './helpers.mjs';

test('native CLI history → UI streaming, tool approval, dialogs, reconnect → native history', {timeout: 120000}, async t => {
  const f = await fixture(); t.after(() => f.close());
  // Write through the official CLI's SessionManager, then read through the WebUI.
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = f.agentDir;
  const native = SessionManager.create(f.cwd);
  if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = previous;
  assert.equal(native.getSessionDir(), f.workspace.sessionDir, 'native default directory mapping');
  native.appendMessage({role: 'user', content: 'Original CLI message', timestamp: Date.now() - 10000});
  native.appendSessionInfo('Shared native session');
  const path = native.getSessionFile();
  const before = await readFile(path, 'utf8');
  const list = await f.client.sessions.list(f.workspace.id);
  assert.equal(list.length, 1);
  assert.equal(list[0].name, 'Shared native session');
  const preview = await f.client.sessions.preview(list[0].ref);
  assert.equal(preview.messages[0].content, 'Original CLI message');
  assert.equal(f.host.runtimes.runtimes.size, 0, 'preview must not initialize an agent');
  assert.equal(await readFile(path, 'utf8'), before, 'preview must not rewrite native JSONL');
  // Programmatic callers may run with node --input-type=module; worker files
  // must not inherit an entry-point-only option.
  process.execArgv.push('--input-type=module');
  let runtime;
  try {runtime = await ready(f, {sessionRef: list[0].ref});} finally {process.execArgv.pop();}
  assert.equal(runtime.sessionId, native.getSessionId());
  assert.equal(runtime.cwd, f.cwd);
  assert.ok(runtime.commands.some(c => c.name === 'webui-dialogs'));
  assert.ok(runtime.tools.some(c => c.name === 'webui_echo'));
  assert.ok(runtime.widgets.verification);
  assert.ok(runtime.models.some(m => m.provider === 'webui-test' && m.available));
  assert.deepEqual(runtime.thinkingLevels, ['off', 'minimal', 'low', 'medium', 'high'], 'thinking is available without a reasoning declaration');
  await f.client.execution.setThinking(runtime.id, 'medium');
  assert.equal((await f.client.sessions.snapshot(runtime.id)).thinking, 'medium', 'selected level is recorded even when the model omits reasoning');
  await f.client.auth.setKey(runtime.id, 'anthropic', 'offline-auth-verification');
  assert.equal(JSON.parse(await readFile(join(f.agentDir, 'auth.json'), 'utf8')).anthropic.type, 'api_key');
  assert.ok(!JSON.stringify(await f.client.auth.list(runtime.id)).includes('offline-auth-verification'));
  const events = [];
  const connections = [];
  let stop = f.client.subscribe(runtime.id, e => events.push(e), connected => connections.push(connected));
  t.after(() => stop());
  await waitFor(() => events, e => e.some(x => x.type === 'snapshot'), 'WebSocket initial snapshot');
  const requestId = 'idempotent-native-prompt';
  const request = {runtimeId: runtime.id, text: 'Hello from the WebUI', requestId};
  await Promise.all([f.client.execution.submit(request), f.client.execution.submit(request)]);
  let current = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => !s.streaming && s.messages.some(m => m.role === 'assistant'), 'native response');
  assert.equal(current.messages.filter(m => m.role === 'user' && JSON.stringify(m.content).includes(request.text)).length, 1);
  assert.equal(current.autoCompact, false, 'native compaction setting is exposed');
  assert.ok((current.usage.tokens.input + current.usage.tokens.cacheRead + current.usage.tokens.cacheWrite) > 0 && current.usage.tokens.output > 0 && current.usage.tokens.total > 0, 'native token totals are exposed');
  assert.equal(current.usage.contextUsage.contextWindow, 128000, 'native context window is exposed');
  assert.ok(current.usage.contextUsage.tokens > 0 && current.usage.contextUsage.percent > 0, 'native context usage is exposed');
  const lastAssistant = current.messages.filter(m => m.role === 'assistant').at(-1);
  assert.ok(lastAssistant.durationMs > 0 && lastAssistant.usage.output > 0, 'per-response duration and tokens are exposed');
  assert.ok(events.some(e => e.type === 'pi' && e.data.type === 'message_update'), 'real native streaming events');
  await assert.rejects(f.client.execution.submit({...request, text: 'Different contents'}), e => e.code === 'REQUEST_ID_CONFLICT');
  await f.client.execution.submit({runtimeId: runtime.id, text: 'use test tool'});
  current = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => s.interactions.some(i => i.kind === 'confirm'), 'native tool approval');
  const interaction = current.interactions.find(i => i.kind === 'confirm');
  assert.ok(interaction.expiresAt > Date.now());
  await f.client.interactions.respond(runtime.id, interaction.id, true);
  current = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => !s.streaming && s.messages.some(m => m.role === 'toolResult'), 'native tool completion');
  assert.ok(current.messages.some(m => m.toolName === 'webui_echo' && JSON.stringify(m.content).includes('Native tool result')));
  await assert.rejects(f.client.interactions.respond(runtime.id, interaction.id, true), e => e.code === 'INTERACTION_EXPIRED');
  const dialogs = f.client.execution.submit({runtimeId: runtime.id, text: '/webui-dialogs'});
  for (const [kind, value] of [['select', 'Second'], ['input', 'Browser input'], ['editor', 'Browser edit']]) {
    const state = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => s.interactions.some(i => i.kind === kind), kind + ' interaction');
    if(kind === 'input') {assert.equal(state.interactions.find(i => i.kind === kind).placeholder, 'Example'); assert.equal(state.interactions.find(i => i.kind === kind).prefill, undefined);}
    await f.client.interactions.respond(runtime.id, state.interactions.find(i => i.kind === kind).id, value);
  }
  await dialogs;
  await waitFor(() => f.client.sessions.snapshot(runtime.id), s => s.messages.some(m => m.customType === 'webui-verification'), 'custom native extension history');
  await f.client.execution.submit({runtimeId: runtime.id, text: 'long response'});
  await waitFor(() => f.client.sessions.snapshot(runtime.id), s => s.streaming && s.messages.at(-1)?.role === 'assistant', 'partial streaming message');
  const connectionCount = connections.length;
  stop();
  await delay(60);
  assert.equal(connections.length, connectionCount, 'unsubscribe must not report a failed connection');
  const reconnect = [];
  stop = f.client.subscribe(runtime.id, e => reconnect.push(e));
  const synced = await waitFor(() => reconnect, e => e.some(x => x.type === 'snapshot'), 'reconnect snapshot');
  assert.equal(synced[0].type, 'snapshot');
  assert.ok(synced[0].data.messages.at(-1).content.length > 0, 'reconnect preserves partial assistant output');
  await f.client.execution.abort(runtime.id);
  await waitFor(() => f.client.sessions.snapshot(runtime.id), s => !s.streaming, 'abort');
  const fromCli = SessionManager.open(path, dirname(path));
  assert.ok(fromCli.getEntries().some(e => e.type === 'message' && e.message.role === 'toolResult'));
  assert.ok(fromCli.getEntries().some(e => e.type === 'custom_message' && e.customType === 'webui-verification'));
  const entries = fromCli.getEntries();
  assert.equal(new Set(entries.map(e => e.id)).size, entries.length);
  assert.ok((await readFile(path, 'utf8')).startsWith(before), 'UI appends to the native session');
  await f.client.sessions.release(runtime.id);
  // An independent CLI can continue after the UI runtime releases the file.
  fromCli.appendMessage({role: 'user', content: 'Continued in CLI', timestamp: Date.now()});
  const reopened = await ready(f, {sessionRef: list[0].ref});
  assert.ok(reopened.messages.some(m => JSON.stringify(m.content).includes('Continued in CLI')));
  await f.client.sessions.command(reopened.id, 'name', {name: 'Renamed through native SDK'});
  assert.equal(SessionManager.open(path, dirname(path)).getSessionName(), 'Renamed through native SDK');
});

test('regenerate and edit create recoverable native branches', {timeout: 60000}, async t => {
  const f = await fixture(); t.after(() => f.close());
  const runtime = await ready(f);
  await f.client.execution.submit({runtimeId: runtime.id, text: 'Original task'});
  let current = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => !s.streaming && s.messages.some(m => m.role === 'assistant'), 'branch source');
  const firstUser = current.messages.find(m => m.role === 'user');
  const firstAssistant = current.messages.filter(m => m.role === 'assistant').at(-1);
  const sessionId = current.sessionId;

  const navigated = await f.client.sessions.command(runtime.id, 'tree', {entryId: firstUser.entryId});
  assert.equal(navigated.data?.editorText, 'Original task', 'navigating to a user message restores its text');
  await f.client.sessions.command(runtime.id, 'regenerate', {entryId: firstUser.entryId});
  current = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => !s.streaming && s.messages.some(m => m.role === 'assistant' && m.entryId !== firstAssistant.entryId), 'regenerated branch');
  assert.equal(current.sessionId, sessionId, 'regenerate stays in the same native session');
  const regeneratedUser = current.messages.find(m => m.role === 'user');
  assert.notEqual(regeneratedUser.entryId, firstUser.entryId);
  assert.equal(current.tree.filter(n => n.role === 'user').length, 2, 'old user branch remains in the tree');

  await f.client.sessions.command(runtime.id, 'edit', {entryId: regeneratedUser.entryId, text: 'Edited task'});
  current = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => !s.streaming && JSON.stringify(s.messages.find(m => m.role === 'user')?.content).includes('Edited task'), 'edited branch');
  assert.equal(current.sessionId, sessionId, 'edit stays in the same native session');
  assert.equal(current.tree.filter(n => n.role === 'user').length, 3, 'edited branch remains in the tree');
  const editedAssistant = current.messages.filter(m => m.role === 'assistant').at(-1);

  await f.client.sessions.command(runtime.id, 'fork', {entryId: editedAssistant.entryId, position: 'at'});
  const forked = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => s.sessionId !== sessionId && s.status === 'idle', 'fork at assistant');
  assert.notEqual(forked.sessionId, sessionId);
  assert.ok(forked.messages.some(m => JSON.stringify(m.content).includes('Edited task')), 'fork keeps the branch through the response');
  const sessions = await f.client.sessions.list(f.workspace.id);
  assert.ok(sessions.some(s => s.id === sessionId), 'old session remains recoverable');
  assert.ok(sessions.some(s => s.id === forked.sessionId), 'forked session is listed');
});

test('host roots, remote origin, device scopes, revocation and private files', {timeout: 60000}, async t => {
  const f = await fixture(); t.after(() => f.close());
  assert.equal((await fetch(f.host.url + '/api/v1/host')).status, 401);
  const settingsPath = join(f.agentDir, 'settings.json');
  const settings = JSON.parse(await readFile(settingsPath, 'utf8'));
  for(const [policy, expected] of [['always', true], ['never', false], ['ask', null]]) {
    await writeFile(settingsPath, JSON.stringify({...settings, defaultProjectTrust: policy}));
    assert.equal((await f.client.workspaces.open(f.cwd)).trusted, expected, 'reuse native project trust policy');
  }
  assert.equal((await fetch(f.host.url + '/api/v1/connect', {method: 'POST', headers: {origin: 'https://untrusted.invalid', 'content-type': 'application/json'}, body: JSON.stringify({credential: f.host.auth.bootstrap})})).status, 403);
  await assert.rejects(f.client.workspaces.open('/etc'), e => e.code === 'WORKSPACE_ACCESS_DENIED');
  const parent = await f.client.workspaces.open(f.directory);
  await assert.rejects(f.client.files.read(parent.id, 'state/devices.json'), e => e.code === 'PRIVATE_PATH');
  await assert.rejects(f.client.files.read(parent.id, 'agent/settings.json'), e => e.code === 'PRIVATE_PATH');
  await writeFile(join(f.directory, 'outside.txt'), 'outside');
  await symlink(join(f.directory, 'outside.txt'), join(f.cwd, 'escape.txt'));
  await assert.rejects(f.client.files.read(f.workspace.id, 'escape.txt'), e => e.code === 'PATH_OUTSIDE_WORKSPACE');
  const file = await f.client.files.read(f.workspace.id, 'README.md');
  assert.match(file.content, /Verification workspace/);
  const pairing = await f.client.devices.pair(['read']);
  const viewer = createWorkbenchClient({baseUrl: f.host.url});
  const connected = await viewer.connect(pairing.code, 'Read-only phone');
  assert.equal((await viewer.host.describe()).device.name, 'Read-only phone');
  await assert.rejects(viewer.sessions.open({workspaceId: f.workspace.id}), e => e.code === 'FORBIDDEN');
  await assert.rejects(viewer.devices.list(), e => e.code === 'FORBIDDEN');
  await assert.rejects(createWorkbenchClient({baseUrl: f.host.url}).connect(pairing.code), e => e.code === 'UNAUTHORIZED');
  const runtime = await ready(f);
  let closed = false;
  const ticket = await viewer.request('/events/ticket', {});
  const socket = new WebSocket(f.host.url.replace('http:', 'ws:') + '/api/v1/events?runtimeId=' + runtime.id + '&ticket=' + ticket.ticket);
  await new Promise((resolve, reject) => {socket.onopen = resolve; socket.onerror = reject;});
  socket.onclose = () => {closed = true;};
  await f.client.devices.revoke(connected.device.id);
  await waitFor(() => closed, Boolean, 'revoked device socket closes');
  await assert.rejects(viewer.host.describe(), e => e.code === 'UNAUTHORIZED');
  assert.equal((await stat(join(f.stateDir, 'devices.json'))).mode & 0o777, 0o600);
  const page = await fetch(f.host.url);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await page.text(), /<div id="root">/);
});

test('session branches, custom history roots and concurrent UI runtime isolation', {timeout: 60000}, async t => {
  const f = await fixture(); t.after(() => f.close());
  const first = await ready(f);
  const second = await ready(f);
  assert.notEqual(first.id, second.id);
  assert.notEqual(first.sessionId, second.sessionId);
  await f.client.execution.submit({runtimeId: first.id, text: 'Branch source'});
  const current = await waitFor(() => f.client.sessions.snapshot(first.id), s => s.messages.some(m => m.role === 'assistant') && !s.streaming, 'branch source');
  const userEntry = current.tree.find(n => n.role === 'user');
  await f.client.sessions.command(first.id, 'fork', {entryId: userEntry.id});
  const fork = await waitFor(() => f.client.sessions.snapshot(first.id), s => s.sessionId !== first.sessionId && s.status === 'idle', 'native fork');
  assert.equal((await f.client.sessions.snapshot(second.id)).sessionId, second.sessionId);
  assert.notEqual(fork.sessionId, first.sessionId);
  await f.client.execution.submit({runtimeId: first.id, text: 'Fork continuation'});
  await waitFor(() => f.client.sessions.snapshot(first.id), s => s.messages.some(m => m.role === 'assistant') && !s.streaming, 'fork continuation');
  assert.ok((await f.client.sessions.list(f.workspace.id)).length >= 2);
  const other = join(f.directory, 'other-project');
  const archive = join(f.directory, 'archive-history');
  const foreign = SessionManager.create(other, archive);
  foreign.appendMessage({role: 'user', content: 'Another working directory', timestamp: Date.now()});
  f.host.catalog.historyLocations.push(archive);
  const foreignInfo = (await f.client.sessions.list()).find(s => s.id === foreign.getSessionId());
  assert.ok(foreignInfo, 'additional history location is discoverable');
  const foreignRuntime = await ready(f, {workspaceId: f.workspace.id, sessionRef: foreignInfo.ref});
  assert.equal(foreignRuntime.cwd, other, 'historical cwd wins before runtime resources initialize');
  await f.client.execution.submit({runtimeId: foreignRuntime.id, text: 'report cwd'});
  const cwdResponse = await waitFor(() => f.client.sessions.snapshot(foreignRuntime.id), s => s.messages.some(m => m.role === 'assistant') && !s.streaming, 'worker cwd');
  assert.ok(JSON.stringify(cwdResponse.messages.at(-1).content).includes(other), 'extensions observe the same process cwd as native tools');
});

test('existing extension suite loads under the npm host', {skip: !process.env.PI_WEBUI_TEST_EXTENSION_DIR, timeout: 90000}, async t => {
  const f = await fixture([process.env.PI_WEBUI_TEST_EXTENSION_DIR]); t.after(() => f.close());
  await mkdir(join(f.agentDir, 'sub-agent-tasks', 'legacy-job'), {recursive: true});
  await writeFile(join(f.agentDir, 'sub-agent-tasks', 'legacy-job', 'stale.json'), JSON.stringify({
    version: 1, jobId: 'legacy-job', taskId: 'stale', name: 'Stale cross-session scan',
    objective: 'Old unrelated scan', status: 'timed_out', progress: 5,
    createdAt: Date.now() - 86400000, updatedAt: Date.now() - 86400000, revision: 1, stageReports: [], notes: [],
  }));
  const runtime = await ready(f);
  assert.equal(runtime.panels.length, 0, 'legacy disk-hydrated taskPanels from unrelated sessions are excluded');
  assert.ok(runtime.commands.some(c => c.name === 'work'), 'PiAgent work command');
  assert.ok(runtime.tools.some(c => c.name === 'call_capability'), 'PiAgent capability gateway');
  assert.ok(runtime.extensions.filter(e => e.path.startsWith(process.env.PI_WEBUI_TEST_EXTENSION_DIR)).length >= 5);
  await f.client.execution.submit({runtimeId: runtime.id, text: '/work'});
  await waitFor(() => f.client.sessions.snapshot(runtime.id), s => Object.values(s.statuses).some(v => v.includes('WORK')), 'PiAgent native command');
  await f.client.execution.submit({runtimeId: runtime.id, text: '/context'});
  const contextSnap = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => s.interactions.some(i => i.kind === 'custom'), 'PiAgent custom overlay');
  const contextPanel = contextSnap.interactions.find(i => i.kind === 'custom');
  assert.ok(contextPanel?.message && contextPanel.message.length > 20, 'custom overlay rendered content');
  await f.client.interactions.respond(runtime.id, contextPanel.id, '关闭');
  await waitFor(() => f.client.sessions.snapshot(runtime.id), s => !s.interactions.some(i => i.id === contextPanel.id), 'PiAgent custom overlay closed');
  const errors = runtime.diagnostics.filter(d => d.includes('Failed to load extension'));
  assert.deepEqual(errors, []);
});

test('native Pi 1.8 console operations: bash, tool toggle, labels, queue, runtime controls, clone and HTML export', {timeout: 90000}, async t => {
  const f = await fixture(); t.after(() => f.close());
  const runtime = await ready(f);
  const events = [];
  const stop = f.client.subscribe(runtime.id, e => events.push(e));
  t.after(() => stop());

  // Runtime policy toggles & lightweight 'state' delta events
  await f.client.sessions.command(runtime.id, 'autoCompact', {enabled: true});
  await f.client.sessions.command(runtime.id, 'autoRetry', {enabled: false});
  await f.client.sessions.command(runtime.id, 'steeringMode', {mode: 'all'});
  await f.client.sessions.command(runtime.id, 'cacheWarming', {mode: 'streaming'});
  let snap = await f.client.sessions.snapshot(runtime.id);
  assert.equal(snap.autoCompact, true);
  assert.equal(snap.autoRetry, false);
  assert.equal(snap.steeringMode, 'all');
  assert.equal(snap.cacheWarming, 'streaming');
  assert.ok(events.some(e => e.type === 'state'), 'lightweight state events are emitted for control updates');

  // Tool toggle
  const initialTools = snap.activeTools;
  assert.ok(initialTools.includes('read'));
  await f.client.execution.setTools(runtime.id, initialTools.filter(name => name !== 'read'));
  snap = await f.client.sessions.snapshot(runtime.id);
  assert.ok(!snap.activeTools.includes('read'));
  await f.client.execution.setTools(runtime.id, initialTools);

  // Native ! and !! bash execution
  await f.client.execution.bash(runtime.id, 'printf "hello-bash"', true);
  snap = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => !s.bashRunning && s.messages.some(m => m.bashCommand === 'printf "hello-bash"'), 'native bash execution');
  const bashMsg = snap.messages.find(m => m.bashCommand === 'printf "hello-bash"');
  assert.equal(bashMsg.excludeFromContext, true);
  assert.equal(bashMsg.exitCode, 0);
  assert.match(String(bashMsg.content), /hello-bash/);

  // Prompt, tree label, HTML export, and clone
  await f.client.execution.submit({runtimeId: runtime.id, text: 'Labeled turn'});
  snap = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => !s.streaming && s.messages.some(m => m.role === 'assistant'), 'labeled assistant response');
  const userMsg = snap.messages.find(m => m.role === 'user');
  await f.client.sessions.label(runtime.id, userMsg.entryId, 'checkpoint-1');
  snap = await f.client.sessions.snapshot(runtime.id);
  assert.equal(snap.tree.find(n => n.id === userMsg.entryId)?.label, 'checkpoint-1');

  const exported = await fetch(f.host.url + '/api/v1/runtimes/' + runtime.id + '/export', {headers: {authorization: 'Bearer ' + f.client.token}});
  assert.equal(exported.status, 200);
  assert.match(exported.headers.get('content-type') ?? '', /text\/html/);
  const html = await exported.text();
  assert.match(html, /<title>Session Export<\/title>/);
  const encodedPayload = html.match(/<script id="session-data" type="application\/json">([^<]+)<\/script>/)?.[1];
  assert.ok(encodedPayload, 'HTML export embeds base64 session data');
  assert.match(Buffer.from(encodedPayload, 'base64').toString('utf8'), /Labeled turn/);

  const originalSessionId = snap.sessionId;
  await f.client.sessions.clone(runtime.id);
  const cloned = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => s.sessionId !== originalSessionId && s.status === 'idle', 'clone session');
  assert.notEqual(cloned.sessionId, originalSessionId);
  assert.ok(cloned.messages.some(m => JSON.stringify(m.content).includes('Labeled turn')));

  // Component-factory widgets, editor state, & interactive custom overlays
  await f.client.execution.submit({runtimeId: runtime.id, text: '/webui-custom'});
  const customSnap = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => s.interactions.some(i => i.kind === 'custom') && Array.isArray(s.widgets['dynamic-factory']), 'custom extension widget & overlay');
  assert.equal(customSnap.widgets['dynamic-factory'][0], 'Factory widget (84)');
  assert.equal(customSnap.widgets['dynamic-factory'][1], 'Editor: seed+more');
  const customDialog = customSnap.interactions.find(i => i.kind === 'custom');
  assert.match(customDialog.message, /Selected: 0/);
  const stepDown = await f.client.interactions.sendKey(runtime.id, customDialog.id, '\x1b[B');
  assert.equal(stepDown.keptOpen, true);
  const updatedCustom = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => s.interactions.find(i => i.id === customDialog.id)?.message?.includes('Selected: 1'), 'custom overlay key navigation');
  assert.match(updatedCustom.interactions.find(i => i.id === customDialog.id).message, /Selected: 1/);
  await f.client.interactions.sendKey(runtime.id, customDialog.id, '\r');
  const settledCustom = await waitFor(() => f.client.sessions.snapshot(runtime.id), s => !s.interactions.some(i => i.id === customDialog.id) && s.statuses['custom-done'] === 'picked:1', 'custom overlay confirmed');
  assert.equal(settledCustom.statuses['custom-done'], 'picked:1');

  // Pre-Agent extension catalog, native startup enable/disable toggle, and live capability details
  const initialConfig = await f.client.configuration.describe(f.workspace.id);
  assert.ok(initialConfig.extensions?.some(e => e.path === 'builtin:mcp' && e.enabled === true), 'builtin extensions discovered pre-Agent');
  assert.ok(initialConfig.extensions?.some(e => e.path.endsWith('offline-extension.ts') && e.configurable === false), 'host extension flag surfaced read-only');
  const disabledConfig = await f.client.configuration.setExtensionEnabled(f.workspace.id, 'builtin:mcp', false);
  assert.equal(disabledConfig.extensions.find(e => e.path === 'builtin:mcp')?.enabled, false);
  const reenabledConfig = await f.client.configuration.setExtensionEnabled(f.workspace.id, 'builtin:mcp', true);
  assert.equal(reenabledConfig.extensions.find(e => e.path === 'builtin:mcp')?.enabled, true);
  const quietSaved = await f.client.configuration.saveDefaults(f.workspace.id, {quietStartup: 'header'});
  assert.equal(quietSaved.quietStartup, 'header');
  const offlineExt = settledCustom.extensions.find(e => e.path.endsWith('offline-extension.ts'));
  assert.ok(offlineExt?.toolDetails?.some(t => t.name === 'webui_echo' && t.description?.includes('confirmation')), 'live tool descriptions captured per extension');
  assert.ok(offlineExt?.commandDetails?.some(c => c.name === 'webui-custom' && c.description?.includes('interactive custom overlays')), 'live command descriptions captured per extension');
});

function generateTotp(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0; const bytes = [];
  for (const ch of secret.toUpperCase().replace(/[\s=]+/g, '')) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 1000 / 30)));
  const hmac = createHmac('sha1', Buffer.from(bytes)).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin = ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
  return String(bin % 1000000).padStart(6, '0');
}

test('password, TOTP 2FA, scoped API keys, and host listen configuration', {timeout: 60000}, async t => {
  const f = await fixture(); t.after(() => f.close());

  // 1. Password + TOTP setup & login
  assert.deepEqual(await f.client.authMethods(), {connectionKeyEnabled: true, passwordEnabled: false, totpRequiredForPassword: false});
  await f.client.devices.setPassword('super-secret-pass');
  assert.equal((await f.client.authMethods()).passwordEnabled, true);

  const passClient = createWorkbenchClient({baseUrl: f.host.url});
  await assert.rejects(passClient.connectWithPassword('wrong-pass'), e => e.code === 'UNAUTHORIZED');
  await passClient.connectWithPassword('super-secret-pass', undefined, 'Password client');
  assert.equal((await passClient.host.describe()).device.name, 'Password client');

  const setup = await f.client.devices.setupTotp();
  assert.match(setup.otpauthUrl, /^otpauth:\/\/totp\//);
  await f.client.devices.verifyTotp(generateTotp(setup.secret));
  assert.equal((await f.client.authMethods()).totpRequiredForPassword, true);

  const totpClient = createWorkbenchClient({baseUrl: f.host.url});
  await assert.rejects(totpClient.connectWithPassword('super-secret-pass'), e => e.code === 'TOTP_REQUIRED');
  await totpClient.connectWithPassword('super-secret-pass', generateTotp(setup.secret), '2FA client');
  assert.equal((await totpClient.host.describe()).device.name, '2FA client');

  await f.client.devices.disableTotp();
  await f.client.devices.setPassword('');
  assert.equal((await f.client.authMethods()).passwordEnabled, false);

  // 2. Scoped API key creation, direct Bearer invocation, browser connect, and revocation
  const createdKey = await f.client.devices.createKey('Dashboard key', ['read']);
  assert.ok(createdKey.key.startsWith('piw_'));
  const directBearer = createWorkbenchClient({baseUrl: f.host.url, token: createdKey.key});
  assert.equal((await directBearer.host.describe()).device.name, 'Key: Dashboard key');
  await assert.rejects(directBearer.devices.list(), e => e.code === 'FORBIDDEN');

  const keyConnect = createWorkbenchClient({baseUrl: f.host.url});
  await keyConnect.connect(createdKey.key, 'Key panel session');
  assert.deepEqual((await keyConnect.host.describe()).device.scopes, ['read']);

  await f.client.devices.revokeKey(createdKey.id);
  await assert.rejects(directBearer.host.describe(), e => e.code === 'UNAUTHORIZED');

  // 3. Host listen configuration persistence & live allowed origins
  const netBefore = await f.client.host.network();
  assert.equal(netBefore.active.host, '127.0.0.1');
  const netUpdated = await f.client.host.saveNetwork({host: '0.0.0.0', port: 4888, allowInsecure: true, allowedOrigins: ['http://127.0.0.1:5173']});
  assert.equal(netUpdated.config.host, '0.0.0.0');
  assert.equal(netUpdated.config.port, 4888);
  assert.equal(netUpdated.restartRequired, true);
  assert.deepEqual(netUpdated.active.allowedOrigins, ['http://127.0.0.1:5173']);
  const hostJson = JSON.parse(await readFile(join(f.stateDir, 'host.json'), 'utf8'));
  assert.equal(hostJson.port, 4888);
});

test('file preview (svg source) and workspace git diff viewer endpoint', {timeout: 60000}, async t => {
  const f = await fixture(); t.after(() => f.close());

  await writeFile(join(f.cwd, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>');
  const svgFile = await f.client.files.read(f.workspace.id, 'icon.svg');
  assert.equal(svgFile.mimeType, 'image/svg+xml');
  assert.ok(svgFile.content?.includes('<circle'), 'SVG readFile exposes source text alongside SVG MIME');

  const nonGitDiff = await f.client.files.diff(f.workspace.id);
  assert.equal(nonGitDiff.gitAvailable, false);
  assert.deepEqual(nonGitDiff.files, []);

  const git = (...args) => execFileSync('git', args, {cwd: f.cwd, encoding: 'utf8'});
  git('init');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test User');
  await writeFile(join(f.cwd, 'tracked.txt'), 'line1\nline2\n');
  git('add', 'tracked.txt');
  git('commit', '-m', 'init');

  await writeFile(join(f.cwd, 'tracked.txt'), 'line1\nline2-updated\nline3\n');
  const fullDiff = await f.client.files.diff(f.workspace.id);
  assert.equal(fullDiff.gitAvailable, true);
  const modified = fullDiff.files.find(item => item.path === 'tracked.txt');
  const untracked = fullDiff.files.find(item => item.path === 'icon.svg');
  assert.equal(modified?.status, 'modified');
  assert.equal(modified?.additions, 2);
  assert.equal(modified?.deletions, 1);
  assert.match(modified?.patch ?? '', /\+line2-updated/);
  assert.equal(untracked?.status, 'untracked');
  assert.match(untracked?.patch ?? '', /\+<svg/);

  const singleDiff = await f.client.files.diff(f.workspace.id, 'tracked.txt');
  assert.equal(singleDiff.files.length, 1);
  assert.equal(singleDiff.files[0].path, 'tracked.txt');
  await assert.rejects(f.client.files.diff(f.workspace.id, '../outside.txt'), e => e.code === 'PATH_OUTSIDE_WORKSPACE');

  await writeFile(join(f.cwd, 'clip.mp3'), Buffer.from('0123456789abcdef'));
  await writeFile(join(f.cwd, 'movie.mp4'), Buffer.from('mp4bytes-sample'));
  await writeFile(join(f.cwd, 'report.pdf'), Buffer.from('%PDF-1.4\n'));
  const resolved = await f.client.files.resolve(f.workspace.id, [
    'clip.mp3',
    `file://${join(f.cwd, 'movie.mp4')}`,
    'report.pdf',
    'missing.txt',
    '../outside.txt',
  ]);
  assert.equal(resolved.length, 3);
  assert.equal(resolved.find(x => x.path === 'clip.mp3')?.kind, 'audio');
  assert.equal(resolved.find(x => x.path === 'movie.mp4')?.kind, 'video');
  assert.equal(resolved.find(x => x.path === 'report.pdf')?.kind, 'pdf');

  const audioInfo = resolved.find(x => x.path === 'clip.mp3');
  const { token: mediaToken } = await createWorkbenchClient({ baseUrl: f.host.url }).connect(f.host.auth.bootstrap, 'Range test');
  const rangeRes = await fetch(f.host.url + audioInfo.inlineUrl, {
    headers: { authorization: 'Bearer ' + mediaToken, range: 'bytes=2-6' },
  });
  assert.equal(rangeRes.status, 206);
  assert.equal(rangeRes.headers.get('content-type'), 'audio/mpeg');
  assert.equal(rangeRes.headers.get('content-range'), 'bytes 2-6/16');
  assert.equal(await rangeRes.text(), '23456');
});
