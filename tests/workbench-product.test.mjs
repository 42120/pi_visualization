import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {SessionManager} from '@earendil-works/pi-coding-agent';
import {startServer} from '../packages/app/dist/server/index.js';
import {createWorkbenchClient} from '../packages/sdk/dist/index.js';
import {tsImport} from 'tsx/esm/api';
import {fixture,ready,waitFor} from './helpers.mjs';

test('browser cookies isolate local host instances while keeping existing browser connections compatible', async t=>{
  const a=await fixture();t.after(()=>a.close());const b=await fixture();t.after(()=>b.close());
  async function connect(host){const response=await fetch(host.url+'/api/v1/connect',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({credential:host.auth.bootstrap,name:'Cookie verification'})});assert.equal(response.status,200);const cookie=response.headers.get('set-cookie');assert.match(cookie,/HttpOnly; SameSite=Strict/);return cookie.split(';')[0];}
  const first=await connect(a.host);const second=await connect(b.host);
  assert.notEqual(first.split('=')[0],second.split('=')[0],'cookies share a domain but must use distinct host names');
  const cookies=first+'; '+second+'; pi_webui=another-old-host-token';
  for(const host of [a.host,b.host]){const response=await fetch(host.url+'/api/v1/host',{headers:{cookie:cookies}});assert.equal(response.status,200);assert.equal((await response.json()).hostId,host.auth.hostId);}
  const legacy='pi_webui='+first.split('=')[1];assert.equal((await fetch(a.host.url+'/api/v1/host',{headers:{cookie:legacy}})).status,200,'existing browser cookies still authenticate');
  const logout=await fetch(a.host.url+'/api/v1/logout',{method:'POST',headers:{cookie:cookies,'content-type':'application/json'},body:'{}'});
  assert.equal(logout.status,200);assert.ok(logout.headers.get('set-cookie').startsWith(first.split('=')[0]+'=;'));
  assert.equal((await fetch(a.host.url+'/api/v1/host',{headers:{cookie:cookies}})).status,401);
  assert.equal((await fetch(b.host.url+'/api/v1/host',{headers:{cookie:cookies}})).status,200,'logout does not disconnect the other host');
});

test('settings and model defaults work before an Agent, launch selections stay session-local', {timeout:60000}, async t=>{
  const f=await fixture();t.after(()=>f.close());
  const path=join(f.agentDir,'settings.json');const before=await readFile(path,'utf8');
  const configuration=await f.client.configuration.describe(f.workspace.id);
  assert.equal(f.host.runtimes.runtimes.size,0);
  assert.equal(configuration.defaultModel,'webui-test/faux-1');
  assert.ok(configuration.models.some(model=>model.provider==='anthropic'));
  assert.equal(await readFile(path,'utf8'),before,'reading settings must not rewrite native configuration');
  const saved=await f.client.configuration.saveDefaults(f.workspace.id,{model:'webui-test/faux-1',thinking:'high',cacheWarming:'idle',transport:'auto',steeringMode:'all',notices:{cacheMisses:false}});
  assert.equal(saved.thinking,'high');
  assert.equal(saved.cacheWarming,'idle');
  assert.equal(saved.steeringMode,'all');
  assert.equal(saved.notices.cacheMisses,false);
  assert.deepEqual(JSON.parse(await readFile(path,'utf8')).compaction,{enabled:false});
  const withKey=await f.client.configuration.setKey(f.workspace.id,'anthropic','isolated-product-verification-key');
  assert.equal(f.host.runtimes.runtimes.size,0,'saving an API key must not create an Agent');
  assert.ok(withKey.providers.find(provider=>provider.id==='anthropic').configured);
  assert.ok(!JSON.stringify(withKey).includes('isolated-product-verification-key'));
  assert.equal(JSON.parse(await readFile(join(f.agentDir,'auth.json'),'utf8')).anthropic.type,'api_key');
  const runtime=await ready(f,{workspaceId:f.workspace.id,model:'webui-test/faux-1',thinking:'low'});
  assert.equal(runtime.model,'webui-test/faux-1');assert.equal(runtime.thinking,'low');
  assert.equal(JSON.parse(await readFile(path,'utf8')).defaultThinkingLevel,'high','conversation selection must not replace shared defaults');
  const pairing=await f.client.devices.pair(['read']);const viewer=createWorkbenchClient({baseUrl:f.host.url});await viewer.connect(pairing.code);
  assert.ok((await viewer.configuration.describe(f.workspace.id)).models.length);
  await assert.rejects(viewer.configuration.saveDefaults(f.workspace.id,{thinking:'off'}),error=>error.code==='FORBIDDEN');
  await assert.rejects(viewer.configuration.setKey(f.workspace.id,'anthropic','blocked'),error=>error.code==='FORBIDDEN');
  await assert.rejects(f.client.configuration.saveDefaults(f.workspace.id,{model:'invalid\nmodel'}),error=>error.code==='INVALID_MODEL');
  await assert.rejects(f.client.configuration.saveDefaults(f.workspace.id,{model:'anthropic/test',thinking:'unknown'}),error=>error.code==='INVALID_THINKING');
  assert.equal((await f.client.configuration.describe(f.workspace.id)).defaultModel,'webui-test/faux-1','invalid input must not partially replace model defaults');
});

test('rename uses native session metadata; pin/archive preferences preserve the history file', {timeout:60000}, async t=>{
  const f=await fixture();t.after(()=>f.close());
  const runtime=await ready(f);await f.client.execution.submit({runtimeId:runtime.id,text:'A shared conversation'});
  await waitFor(()=>f.client.sessions.snapshot(runtime.id),state=>!state.streaming&&state.messages.some(message=>message.role==='assistant'),'offline response');
  const [session]=await f.client.sessions.list(f.workspace.id);const nativeId=session.id;
  await f.client.sessions.rename(session.ref,'Renamed while live',session.modified);
  assert.equal((await f.client.sessions.snapshot(runtime.id)).name,'Renamed while live');
  await f.client.sessions.release(runtime.id);
  const latest=await f.client.sessions.preview(session.ref);
  assert.equal(latest.model,'webui-test/faux-1','history preview restores the saved model before creating an Agent');
  const renamed=await f.client.sessions.rename(session.ref,'Renamed from history',latest.session.modified);
  assert.equal(renamed.id,nativeId);assert.equal(f.host.runtimes.runtimes.size,0);
  assert.equal(SessionManager.open(f.host.catalog.getPath(session.ref)).getSessionName(),'Renamed from history');
  const history=await readFile(f.host.catalog.getPath(session.ref),'utf8');
  await f.client.host.savePreferences({pinnedSessions:[session.ref],archivedSessions:[],theme:'light'});
  await f.client.host.savePreferences({pinnedSessions:[],archivedSessions:[session.ref]});
  assert.deepEqual((await f.client.host.preferences()).settings.archivedSessions,[session.ref]);
  assert.equal(await readFile(f.host.catalog.getPath(session.ref),'utf8'),history,'UI organization must not rewrite native history');
  await assert.rejects(f.client.sessions.rename(session.ref,'stale edit','1900-01-01T00:00:00.000Z'),error=>error.code==='SESSION_EXTERNALLY_MODIFIED');
  await assert.rejects(f.client.sessions.rename(session.ref,' '),error=>error.code==='INVALID_NAME');
  assert.equal((await f.client.sessions.preview(session.ref)).session.messageCount,latest.session.messageCount);
});

test('sidebar organization and draft persistence isolate conversations without persisting image bytes', async()=>{
  const {preferencesFrom,organizeSession,sessionGroups,sortProjects,updateDraft,serializeDrafts,restoreDrafts}=await tsImport('../packages/web/src/workbench-state.ts',import.meta.url);
  const preferences=preferencesFrom({theme:'unknown',pinnedSessions:['old','old'],archivedSessions:['today'],favoriteModels:['model',12],projectView:'list',projectSort:'name'});
  assert.equal(preferences.theme,'light');assert.deepEqual(preferences.favoriteModels,['model']);
  assert.equal(preferences.projectView,'list');assert.equal(preferences.projectSort,'name');assert.equal(preferences.projectSortDir,'asc');
  const sortedByName=sortProjects([{name:'Beta',cwd:'/b',lastModified:'2026-10-20T10:00:00Z'},{name:'alpha',cwd:'/a',lastModified:'2026-10-19T10:00:00Z'}],'name','asc');
  assert.deepEqual(sortedByName.map(p=>p.name),['alpha','Beta']);
  const sortedByTime=sortProjects([{name:'Beta',cwd:'/b',lastModified:'2026-10-20T10:00:00Z'},{name:'alpha',cwd:'/a',lastModified:'2026-10-19T10:00:00Z'},{name:'Idle',cwd:'/c',lastModified:'',recentOrder:0}],'recent','desc');
  assert.deepEqual(sortedByTime.map(p=>p.name),['Beta','alpha','Idle']);
  const sessions=[{ref:'old',modified:'2026-10-01T12:00:00',name:'Pinned'},{ref:'today',modified:'2026-10-20T10:00:00',name:'Archived'},{ref:'yesterday',modified:'2026-10-19T12:00:00',name:'Recent'}];
  const groups=sessionGroups(sessions,preferences,false,new Date('2026-10-20T12:00:00'));
  assert.deepEqual(groups.map(group=>[group.label,group.items.map(item=>item.ref)]),[['置顶',['old']],['昨天',['yesterday']]]);
  assert.deepEqual(sessionGroups(sessions,preferences,true,new Date('2026-10-20T12:00:00'))[0].items.map(item=>item.ref),['today']);
  const archived=organizeSession(preferences,'old','archive');assert.ok(!archived.pinnedSessions.includes('old'));assert.ok(archived.archivedSessions.includes('old'));
  let drafts=updateDraft({},'project-a:session-a',{text:'First unfinished task',attachments:[{name:'image.png',mimeType:'image/png',data:'private-image-bytes'}]});
  drafts=updateDraft(drafts,'project-b:new',{text:'A separate draft'});
  const restored=restoreDrafts(serializeDrafts(drafts));
  assert.equal(restored['project-a:session-a'].text,'First unfinished task');assert.equal(restored['project-b:new'].text,'A separate draft');
  assert.deepEqual(restored['project-a:session-a'].attachments,[]);assert.ok(!serializeDrafts(drafts).includes('private-image-bytes'));
  assert.deepEqual(restoreDrafts('invalid'),{});
});

test('command matching prioritizes exact and shortest matches across composer suggestions and palette', async()=>{
  const {matchCommandSuggestions,rankPaletteItems}=await tsImport('../packages/web/src/workbench-state.ts',import.meta.url);
  const commands=[
    {id:'command:plan-review',label:'/plan-review',text:'/plan-review ',description:'Review plans',skill:false,sourceLabel:'扩展'},
    {id:'command:plan',label:'/plan',text:'/plan ',description:'Plan tasks',skill:false,sourceLabel:'扩展'},
    {id:'command:p',label:'/p',text:'/p ',description:'Quick command',skill:false,sourceLabel:'扩展'},
    {id:'skill:plan',label:'/skill:plan',text:'/skill:plan ',description:'Plan skill',skill:true,sourceLabel:'Skill'},
    {id:'command:plans',label:'/plans',text:'/plans ',description:'List plans',skill:false,sourceLabel:'扩展'},
  ];
  assert.deepEqual(matchCommandSuggestions(commands,'/p',false).map(c=>c.label),['/p','/plan','/plans','/plan-review']);
  assert.deepEqual(matchCommandSuggestions(commands,'/plan',false).map(c=>c.label),['/plan','/plans','/plan-review']);
  assert.deepEqual(matchCommandSuggestions([
    {id:'skill:planning',label:'/skill:planning',text:'/skill:planning ',skill:true,sourceLabel:'Skill'},
    {id:'skill:git',label:'/skill:git',text:'/skill:git ',skill:true,sourceLabel:'Skill'},
  ],'',true).map(c=>c.label),['/skill:git','/skill:planning']);

  const actions=[
    {id:'s1',label:'Discuss /plan architecture in session',detail:'project',group:'会话'},
    {id:'c1',label:'/plan-review',detail:'Review plans',group:'命令与模板'},
    {id:'c2',label:'/plan',detail:'Short plan command',group:'命令与模板'},
    {id:'c3',label:'/p',detail:'Shortcut command',group:'命令与模板'},
  ];
  assert.deepEqual(rankPaletteItems(actions,'/p').map(a=>a.label),['/p','/plan','/plan-review','Discuss /plan architecture in session']);
  assert.deepEqual(rankPaletteItems(actions,'/plan').map(a=>a.label),['/plan','/plan-review','Discuss /plan architecture in session']);
});

test('default serve startup preserves historical recent and native session projects across working directories', async t=>{
  const root=await mkdtemp(join(tmpdir(),'pi-webui-roots-'));t.after(()=>rm(root,{recursive:true,force:true}));
  const agentDir=join(root,'agent');const stateDir=join(root,'state');
  const launchDir=join(root,'launch','home');const oldRecent=join(root,'other-disk','demo-app');const oldNative=join(root,'archive-disk','cli-project');
  await mkdir(agentDir,{recursive:true});await mkdir(stateDir,{recursive:true});
  await mkdir(launchDir,{recursive:true});await mkdir(oldRecent,{recursive:true});await mkdir(oldNative,{recursive:true});
  await writeFile(join(stateDir,'preferences.json'),JSON.stringify({recent:[await realpath(oldRecent)],settings:{}}));
  const oldNativeReal=await realpath(oldNative);
  const nativeSessionDir=join(agentDir,'sessions','--archive-disk-cli-project--');
  await mkdir(nativeSessionDir,{recursive:true});
  const sm=SessionManager.create(oldNativeReal,nativeSessionDir);
  sm.appendMessage({role:'user',content:[{type:'text',text:'Historical CLI prompt'}],timestamp:Date.now()});
  await writeFile(join(oldRecent,'README.md'),'# Demo App\nPreview summary line');
  await mkdir(join(oldRecent,'.pi'),{recursive:true});
  const host=await startServer({cwd:launchDir,agentDir,stateDir,port:0});t.after(()=>host.close());
  const client=createWorkbenchClient({baseUrl:host.url});
  await client.connect(host.auth.bootstrap,'Serve roots test');
  const hostInfo=await client.host.describe();
  assert.ok(hostInfo.homeDir,'host metadata exposes homeDir for default existing-project selection');
  const recent=(await client.workspaces.recent()).map(w=>w.cwd);
  assert.ok(recent.includes(await realpath(oldRecent)),'saved recent project outside launch cwd stays visible');
  assert.ok(recent.includes(oldNativeReal),'native historical session project automatically surfaces in recent projects');
  const browsed=await client.workspaces.browse(oldRecent);
  assert.ok(browsed.parent,'parent directory is clickable when outside launch cwd');
  assert.ok(browsed.files?.some(f=>f.name==='README.md'),'browse exposes files inside folder');
  assert.equal(browsed.preview?.hasPiConfig,true);
  assert.match(browsed.preview?.readmeSnippet??'',/Preview summary line/);
  const rootBrowse=await client.workspaces.browse('/');
  assert.equal(rootBrowse.path,'/');
  assert.equal(rootBrowse.parent,null);
  assert.ok(rootBrowse.directories.length>0,'browsing filesystem root lists top-level directories');
  const matched=await client.workspaces.match('demo-app',['README.md','.pi'],launchDir);
  assert.equal(matched.matches[0],await realpath(oldRecent),'directory match resolves host path from folder name and children');
  const all=(await client.sessions.list()).map(s=>s.cwd);
  assert.ok(all.includes(oldNativeReal),'native historical session project outside launch cwd stays visible');
  const restricted=await startServer({cwd:launchDir,agentDir,stateDir:join(root,'state-restricted'),roots:[launchDir],port:0});t.after(()=>restricted.close());
  const restrictedClient=createWorkbenchClient({baseUrl:restricted.url});
  await restrictedClient.connect(restricted.auth.bootstrap,'Restricted roots test');
  await assert.rejects(restrictedClient.workspaces.open('/etc'),e=>e.code==='WORKSPACE_ACCESS_DENIED');
});
