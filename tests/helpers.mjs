import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {startServer} from '../packages/app/dist/server/index.js';
import {createWorkbenchClient} from '../packages/sdk/dist/index.js';

export async function waitFor(read, predicate, label, timeout = 30000) {
  const deadline = Date.now() + timeout;
  let value;
  while (Date.now() < deadline) {
    value = await read();
    if (predicate(value)) return value;
    if (value?.status === 'error') throw new Error(label + ': ' + value.error);
    await delay(60);
  }
  throw new Error('Timed out: ' + label + ' (' + value?.status + ')');
}
export async function fixture(extraExtensions = [], options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'pi-webui-test-'));
  const cwd = join(directory, 'project'); const agentDir = join(directory, 'agent'); const stateDir = join(directory, 'state');
  await Promise.all([mkdir(cwd), mkdir(agentDir), mkdir(join(directory, 'other-project'))]);
  await writeFile(join(cwd, 'README.md'), '# Verification workspace\n\nThis is a disposable native Pi workspace.\n');
  await writeFile(join(agentDir, 'settings.json'), JSON.stringify({defaultProvider: 'webui-test', defaultModel: 'faux-1', compaction: {enabled: false}, retry: {enabled: false}}));
  const host = await startServer({cwd, agentDir, stateDir, roots: [directory], port: 0, userResourceDirs: [join(directory, '.agent')], extensions: [fileURLToPath(new URL('./fixtures/offline-extension.ts', import.meta.url)), ...extraExtensions], ...options});
  const client = createWorkbenchClient({baseUrl: host.url});
  await client.connect(host.auth.bootstrap, 'Integration test');
  const workspace = await client.workspaces.open(cwd);
  return {directory, cwd, agentDir, stateDir, host, client, workspace, async close() {await host.close(); await rm(directory, {recursive: true, force: true});}};
}
export async function ready(f, input = {workspaceId: f.workspace.id}) {
  const initial = await f.client.sessions.open(input);
  return waitFor(() => f.client.sessions.snapshot(initial.id), s => s.status === 'idle', 'native runtime initialization', 60000);
}
