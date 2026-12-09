import {createHash} from 'node:crypto';
import {existsSync,statSync,readFileSync} from 'node:fs';
import {readdir,realpath,stat} from 'node:fs/promises';
import {basename,dirname,join,resolve,relative,isAbsolute,sep} from 'node:path';
import {SessionManager,SettingsManager,ProjectTrustStore,hasTrustRequiringProjectResources,parseSessionEntries,CURRENT_SESSION_VERSION,sessionEntryToContextMessages} from '@earendil-works/pi-coding-agent';
import type {SessionEntry,FileEntry} from '@earendil-works/pi-coding-agent';
import type {Workspace,SessionInfo,SessionPreview,Directory,TranscriptMessage,TreeNode,FilePage,FileContent} from '@pi-webui/sdk/protocol';
import {Store} from '../server/store.js';
import {assert,ApiError} from '../server/errors.js';
export const identity=(path:string)=>createHash('sha256').update(path).digest('hex').slice(0,24);
export const inside=(root:string,path:string)=>{const rel=relative(root,path);return rel===''||(!rel.startsWith('..'+sep)&&rel!=='..'&&!isAbsolute(rel));};
export function treeEntries(entries:SessionEntry[]):TreeNode[]{
  const labels=new Map<string,string|undefined>();
  for(const e of entries)if(e.type==='label')labels.set(e.targetId,e.label||undefined);
  return entries.map(e=>({id:e.id,parentId:e.parentId,type:e.type,role:e.type==='message'?e.message.role:undefined,text:e.type==='message'?textOf('content' in e.message?e.message.content:e.message).slice(0,160):e.type==='custom_message'?e.customType:e.type==='compaction'?'Context compacted':e.type==='branch_summary'?'Branch summary':e.type,label:e.type==='label'?e.label:labels.get(e.id),timestamp:(e as {timestamp?:string}).timestamp}));
}
function textOf(content:unknown):string {if(typeof content==='string')return content;if(Array.isArray(content))return content.map(b=>b.text??b.thinking??'').join(' ');return '';}
export function transcript(entries:SessionEntry[]):TranscriptMessage[] {
  return entries.flatMap(e=>{
    if(e.type==='message'){
      if(e.message.role==='bashExecution')return [{role:'toolResult',toolName:'bash',isError:e.message.exitCode!==0&&!e.message.cancelled,content:'$ '+e.message.command+'\n'+e.message.output,bashCommand:e.message.command,exitCode:e.message.exitCode,cancelled:e.message.cancelled,truncated:e.message.truncated,fullOutputPath:e.message.fullOutputPath,fullOutputError:e.message.fullOutputError,excludeFromContext:e.message.excludeFromContext,timestamp:e.message.timestamp,entryId:e.id}];
      return [{...e.message,entryId:e.id} as unknown as TranscriptMessage];
    }
    if(e.type==='custom_message')return sessionEntryToContextMessages(e).map(m=>({...m,entryId:e.id}) as unknown as TranscriptMessage);
    if(e.type==='compaction')return [{role:'system',content:'Context checkpoint\n'+e.summary,entryId:e.id}];
    if(e.type==='branch_summary')return [{role:'system',customType:'branch_summary',content:'分支摘要\n'+e.summary,entryId:e.id}];
    return [];
  });
}
export class Catalog {
  readonly roots:string[]; readonly workspaces=new Map<string,Workspace>(); readonly refs=new Map<string,string>();
  readonly historyLocations:string[]; readonly trustStore:ProjectTrustStore;
  private store:Store<{recent:string[];settings:Record<string,unknown>}>;
  constructor(readonly agentDir:string,roots:string[],readonly initialCwd:string,readonly stateDir:string,readonly customSessionDir?:string,historyLocations:string[]=[]){
    this.roots=roots.map(p=>resolve(p));this.historyLocations=historyLocations.map(p=>resolve(p));this.store=new Store(stateDir,'preferences.json',{recent:[],settings:{}});this.trustStore=new ProjectTrustStore(agentDir);
  }
  async checkPath(path:string){const actual=await realpath(resolve(path)).catch(()=>{throw new ApiError('WORKSPACE_UNAVAILABLE','Directory does not exist: '+path,404);});assert(this.roots.some(r=>inside(r,actual)),'WORKSPACE_ACCESS_DENIED','Choose a directory within an allowed host root.',403);return actual;}
  async browse(path?:string):Promise<Directory>{
    const current=await this.checkPath(path??this.initialCwd);const dirs=await readdir(current,{withFileTypes:true});
    return{path:current,parent:this.roots.some(r=>inside(r,dirname(current)))&&dirname(current)!==current?dirname(current):null,directories:dirs.filter(d=>d.isDirectory()&&!d.name.startsWith('.')).sort((a,b)=>a.name.localeCompare(b.name)).map(d=>({name:d.name,path:join(current,d.name)})),roots:this.roots};
  }
  resolveSessionDir(cwd:string){
    const settings=SettingsManager.create(cwd,this.agentDir,{projectTrusted:false});
    const configured=this.customSessionDir??process.env.PI_CODING_AGENT_SESSION_DIR??settings.getSessionDir();
    if(configured)return resolve(cwd,configured.replace(/^~(?=$|\/)/,process.env.HOME??''));
    // Native v1.8.0's getDefaultSessionDirPath is not exported from its package root.
    // Keep this mapping isolated and verify it against native SessionManager in integration tests.
    return join(this.agentDir,'sessions','--'+resolve(cwd).replace(/^[/\\]/,'').replace(/[/\\:]/g,'-')+'--');
  }
  effectiveTrust(cwd:string){
    const saved=this.trustStore.get(cwd);
    if(saved!==null)return saved;
    const policy=SettingsManager.create(cwd,this.agentDir,{projectTrusted:false}).getDefaultProjectTrust();
    return policy==='always'?true:policy==='never'?false:null;
  }
  async open(path:string):Promise<Workspace>{
    const cwd=await this.checkPath(path);assert((await stat(cwd)).isDirectory(),'WORKSPACE_UNAVAILABLE','Select a directory.');
    const id=identity(cwd);const ws:Workspace={id,cwd,name:basename(cwd)||cwd,sessionDir:this.resolveSessionDir(cwd),trusted:this.effectiveTrust(cwd),needsTrust:hasTrustRequiringProjectResources(cwd)};
    this.workspaces.set(id,ws);this.store.value.recent=[cwd,...this.store.value.recent.filter(p=>p!==cwd)].slice(0,30);this.store.save();return ws;
  }
  async recent(){const result:Workspace[]=[];for(const cwd of this.store.value.recent){try{const actual=await this.checkPath(cwd);const ws={id:identity(cwd),cwd,name:basename(cwd)||cwd,sessionDir:this.resolveSessionDir(cwd),trusted:this.effectiveTrust(cwd),needsTrust:hasTrustRequiringProjectResources(cwd)};this.workspaces.set(ws.id,ws);if(actual)result.push(ws);}catch{}}return result;}
  getWorkspace(id:string){const ws=this.workspaces.get(id);assert(ws,'WORKSPACE_UNAVAILABLE','Open a workspace first.',404);return ws;}
  reference(path:string){const ref=identity(resolve(path));this.refs.set(ref,resolve(path));return ref;}
  getPath(ref:string){const path=this.refs.get(ref);assert(path,'SESSION_NOT_FOUND','Session not found. Refresh the history list.',404);return path;}
  async list(workspaceId?:string,query=''):Promise<SessionInfo[]>{
    let native:Awaited<ReturnType<typeof SessionManager.list>>=[];
    if(workspaceId){const ws=this.getWorkspace(workspaceId);if(existsSync(ws.sessionDir))native=await SessionManager.list(ws.cwd,ws.sessionDir);}
    else{
      const base=join(this.agentDir,'sessions');const dirs=new Set<string>([...this.historyLocations,...[...this.workspaces.values()].map(w=>w.sessionDir)]);
      if(this.customSessionDir)dirs.add(resolve(this.customSessionDir));
      if(existsSync(base))for(const d of await readdir(base,{withFileTypes:true})){if(d.isDirectory())dirs.add(join(base,d.name));}
      for(const dir of dirs){if(existsSync(dir))native.push(...await SessionManager.listAll(dir));}
    }
    const unique=new Map(native.map(s=>[s.path,s]));
    return [...unique.values()].filter(s=>this.roots.some(r=>inside(r,resolve(s.cwd||this.initialCwd)))) .filter(s=>!query||(s.name+' '+s.firstMessage+' '+s.allMessagesText).toLowerCase().includes(query.toLowerCase())).map(s=>({ref:this.reference(s.path),id:s.id,cwd:s.cwd,name:s.name,created:s.created.toISOString(),modified:s.modified.toISOString(),messageCount:s.messageCount,firstMessage:s.firstMessage,parentSessionPath:s.parentSessionPath})).sort((a,b)=>b.modified.localeCompare(a.modified));
  }
  async preview(ref:string):Promise<SessionPreview>{
    const path=this.getPath(ref);assert(existsSync(path),'SESSION_NOT_FOUND','History file no longer exists.',404);assert(statSync(path).size<100*1024*1024,'HISTORY_TOO_LARGE','History exceeds the 100 MB preview limit.');
    const raw=readFileSync(path,'utf8');const first=JSON.parse(raw.split('\n').find(l=>l.trim())??'{}');assert(first.type==='session'&&first.version<=CURRENT_SESSION_VERSION,'SESSION_FORMAT_UNSUPPORTED','This history format needs a newer Pi runtime.');
    const entries=parseSessionEntries(raw);const history=entries.filter((e):e is SessionEntry=>e.type!=='session');const cwd=first.cwd||this.initialCwd;await this.checkPath(cwd);
    const native=await SessionManager.list(cwd,dirname(path));const item=native.find(s=>s.path===path);assert(item,'SESSION_NOT_FOUND','Could not read native session metadata.');
    const last=history.at(-1)?.id??null;const byId=new Map(history.map(e=>[e.id,e]));const branch:SessionEntry[]=[];let entry=last?byId.get(last):undefined;while(entry){branch.unshift(entry);entry=entry.parentId?byId.get(entry.parentId):undefined;}
    const model=[...branch].reverse().find(e=>e.type==='model_change');
    const thinking=[...branch].reverse().find(e=>e.type==='thinking_level_change');
    return{session:{ref,id:item.id,cwd,name:item.name,created:item.created.toISOString(),modified:item.modified.toISOString(),messageCount:item.messageCount,firstMessage:item.firstMessage},messages:transcript(branch),tree:treeEntries(history),leafId:last,model:model?.type==='model_change'?model.provider+'/'+model.modelId:undefined,thinking:thinking?.type==='thinking_level_change'?thinking.thinkingLevel:undefined};
  }
  async rename(ref:string,name:string,modified?:string){
    assert(name.trim().length>0&&name.length<=200&&!/[\x00-\x1f]/.test(name),'INVALID_NAME','Enter a session name under 200 characters.');
    const before=await this.preview(ref);
    assert(!modified||before.session.modified===modified,'SESSION_EXTERNALLY_MODIFIED','History changed in another program. Refresh before renaming.',409);
    const path=this.getPath(ref);const native=SessionManager.open(path,dirname(path));native.appendSessionInfo(name.trim());
    return(await this.preview(ref)).session;
  }
  preferences(){return this.store.value;}
  savePreferences(settings:Record<string,unknown>){this.store.value.settings={...this.store.value.settings,...settings};this.store.save();}
  async filePath(workspaceId:string,path:string){
    const ws=this.getWorkspace(workspaceId);const full=await realpath(resolve(ws.cwd,path));assert(inside(ws.cwd,full),'PATH_OUTSIDE_WORKSPACE','File is outside this workspace.',403);
    const components=relative(ws.cwd,full).split(sep);assert(!components.some(p=>['.ssh','.aws','.gnupg','.codex'].includes(p))&&!inside(this.agentDir,full)&&!inside(this.stateDir,full),'PRIVATE_PATH','This path is not exposed by the file browser.',403);
    return{ws,full,rel:relative(ws.cwd,full)};
  }
  async files(workspaceId:string,path=''):Promise<FilePage>{
    const{full,rel}=await this.filePath(workspaceId,path);const items=await readdir(full,{withFileTypes:true});const entries=[];
    for(const d of items.filter(d=>!['node_modules','.git','.ssh','.aws','.gnupg','.codex'].includes(d.name)).slice(0,1000)){try{const s=await stat(join(full,d.name));entries.push({name:d.name,path:join(rel,d.name),type:d.isDirectory()?'directory' as const:'file' as const,size:s.size});}catch{}}
    return{path:rel,entries:entries.sort((a,b)=>a.type.localeCompare(b.type)||a.name.localeCompare(b.name))};
  }
  async readFile(workspaceId:string,path:string):Promise<FileContent>{
    const{full,rel}=await this.filePath(workspaceId,path);const s=await stat(full);assert(s.isFile(),'NOT_A_FILE','Select a file.');
    const ext=full.split('.').pop()?.toLowerCase();const image:Record<string,string>={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',svg:'image/svg+xml',pdf:'application/pdf'};
    const mimeType=image[ext??'']??'text/plain';const downloadUrl='/api/v1/download?workspaceId='+workspaceId+'&path='+encodeURIComponent(rel);
    const content=s.size<2*1024*1024&&!image[ext??'']?readFileSync(full,'utf8'):undefined;
    return{path:rel,mimeType,size:s.size,content:content?.includes('\u0000')?undefined:content?.slice(0,200000),truncated:(content?.length??0)>200000,downloadUrl};
  }
}
