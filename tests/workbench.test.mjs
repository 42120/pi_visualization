import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, stat, symlink} from 'node:fs/promises';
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
  assert.ok(current.usage.tokens.input > 0 && current.usage.tokens.total > 0, 'native token totals are exposed');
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
  const runtime = await ready(f);
  assert.ok(runtime.commands.some(c => c.name === 'work'), 'PiAgent work command');
  assert.ok(runtime.tools.some(c => c.name === 'call_capability'), 'PiAgent capability gateway');
  assert.ok(runtime.extensions.filter(e => e.path.startsWith(process.env.PI_WEBUI_TEST_EXTENSION_DIR)).length >= 5);
  await f.client.execution.submit({runtimeId: runtime.id, text: '/work'});
  await waitFor(() => f.client.sessions.snapshot(runtime.id), s => Object.values(s.statuses).some(v => v.includes('WORK')), 'PiAgent native command');
  const errors = runtime.diagnostics.filter(d => d.includes('Failed to load extension'));
  assert.deepEqual(errors, []);
});
