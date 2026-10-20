import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {mkdir, mkdtemp, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const artifacts = join(root, 'artifacts');
const cache = join(tmpdir(), 'pi-webui-npm-cache');
await mkdir(artifacts, {recursive: true});
function run(args, cwd) {
  const result = spawnSync(npm, args, {cwd, encoding: 'utf8', env: {...process.env, npm_config_cache: cache}});
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || 'npm operation failed');
  return result.stdout;
}
const archives = [];
for (const workspace of ['sdk', 'app']) {
  const [packed] = JSON.parse(run(['pack', '--json', '--pack-destination', artifacts], join(root, 'packages', workspace)));
  assert.ok(packed.files.some(f => f.path === 'dist/index.js' || f.path === 'dist/cli.js'));
  assert.ok(packed.files.every(f => !/^(src|node_modules|electron|legacy|tests)\//.test(f.path)));
  if (workspace === 'app') {
    for (const path of ['dist/public/index.html', 'dist/public/sw.js', 'dist/runtime/worker.js']) assert.ok(packed.files.some(f => f.path === path), 'tarball includes ' + path);
  }
  archives.push(join(artifacts, packed.filename));
  console.log('Packed ' + packed.name + '@' + packed.version + ' (' + packed.entryCount + ' files)');
}
const consumer = await mkdtemp(join(tmpdir(), 'pi-webui-install-'));
let child;
try {
  await mkdir(join(consumer, 'project')); await mkdir(join(consumer, 'agent'));
  run(['install', '--ignore-scripts', '--no-audit', '--no-fund', '--package-lock=false', '--prefix', consumer, ...archives], consumer);
  const manifest = JSON.parse(await readFile(join(consumer, 'node_modules/@pi-webui/app/package.json'), 'utf8'));
  assert.equal(manifest.dependencies['@earendil-works/pi-coding-agent'], '1.3.0');
  assert.equal(manifest.dependencies['@pi-webui/sdk'], '0.1.0');
  const cli = join(consumer, 'node_modules/@pi-webui/app/dist/cli.js');
  const help = spawnSync(process.execPath, [cli, '--help'], {cwd: join(consumer, 'project'), encoding: 'utf8'});
  assert.equal(help.status, 0); assert.match(help.stdout, /pi-webui/);
  const stateDir = join(consumer, 'state'); let output = '';
  child = spawn(process.execPath, [cli, 'serve', '--port', '0', '--root', consumer, '--agent-dir', join(consumer, 'agent'), '--state-dir', stateDir], {cwd: join(consumer, 'project'), stdio: ['ignore', 'pipe', 'pipe']});
  child.stdout.on('data', b => {output += b;}); child.stderr.on('data', b => {output += b;});
  let connection;
  for (let i = 0; i < 200; i++) {
    if (child.exitCode !== null) throw new Error('Installed CLI exited: ' + output);
    try {connection = JSON.parse(await readFile(join(stateDir, 'connection.json'), 'utf8')); break;} catch {await delay(50);}
  }
  assert.ok(connection, 'installed CLI started');
  const {createWorkbenchClient} = await import(pathToFileURL(join(consumer, 'node_modules/@pi-webui/sdk/dist/index.js')).href);
  const client = createWorkbenchClient({baseUrl: connection.url});
  await client.connect(connection.connectionKey, 'Clean npm install');
  assert.equal((await client.host.describe()).initialCwd, join(consumer, 'project'));
  assert.match(await (await fetch(connection.url)).text(), /<div id="root">/);
  const workspace = await client.workspaces.open(join(consumer, 'project'));
  const runtime = await client.sessions.open({workspaceId: workspace.id});
  let snapshot;
  for (let i = 0; i < 600; i++) {snapshot = await client.sessions.snapshot(runtime.id); if (snapshot.status !== 'starting') break; await delay(50);}
  assert.equal(snapshot.status, 'idle', snapshot.error);
  assert.ok(snapshot.tools.some(t => t.name === 'read'), 'packaged worker can initialize the native SDK');
  await client.sessions.release(runtime.id);
  console.log('Clean install passed: independent cwd, CLI, client SDK, static WebUI, native worker.');
} finally {
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    await Promise.race([new Promise(resolve => child.once('exit', resolve)), delay(10000).then(() => {child.kill('SIGKILL');})]);
  }
  await rm(consumer, {recursive: true, force: true});
}
