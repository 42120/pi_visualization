import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,mkdir,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {createWorkbenchClient} from '../packages/sdk/dist/index.js';
import {waitFor} from './helpers.mjs';

test('source TypeScript host and worker run in a selected cwd outside the checkout', {timeout:60000}, async t=>{
  const directory=await mkdtemp(join(tmpdir(),'pi-webui-dev-'));
  const cwd=join(directory,'project');await mkdir(cwd);await mkdir(join(directory,'agent'));
  const cli=fileURLToPath(new URL('../packages/app/src/cli.ts',import.meta.url));
  const extension=fileURLToPath(new URL('./fixtures/offline-extension.ts',import.meta.url));
  const child=spawn(process.execPath,['--import',import.meta.resolve('tsx'),cli,'serve',cwd,'--port','0','--root',directory,'--agent-dir',join(directory,'agent'),'--state-dir',join(directory,'state'),'--extension',extension],{cwd,stdio:['ignore','pipe','pipe']});
  let errors='';child.stderr.on('data',b=>{errors+=b;});child.stdout.resume();
  t.after(async()=>{if(child.exitCode===null){child.kill('SIGTERM');await Promise.race([new Promise(resolve=>child.once('exit',resolve)),delay(5000).then(()=>child.kill('SIGKILL'))]);}await rm(directory,{recursive:true,force:true});});
  const connection=await waitFor(async()=>{if(child.exitCode!==null)throw new Error(errors);try{return JSON.parse(await readFile(join(directory,'state','connection.json'),'utf8'));}catch{return null;}},Boolean,'development host');
  const client=createWorkbenchClient({baseUrl:connection.url});await client.connect(connection.connectionKey,'Source verification');
  const workspace=await client.workspaces.open(cwd);const runtime=await client.sessions.open({workspaceId:workspace.id});
  await waitFor(()=>client.sessions.snapshot(runtime.id),s=>s.status==='idle','source worker');
  await client.execution.submit({runtimeId:runtime.id,text:'report cwd'});
  const result=await waitFor(()=>client.sessions.snapshot(runtime.id),s=>!s.streaming&&s.messages.some(m=>m.role==='assistant'),'source provider response');
  assert.ok(JSON.stringify(result.messages.at(-1).content).includes(cwd));
});
