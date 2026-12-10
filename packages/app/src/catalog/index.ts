import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,statSync,readFileSync} from 'node:fs';
import {open as openFile,readdir,realpath,stat} from 'node:fs/promises';
import {basename,dirname,join,resolve,relative,isAbsolute,sep} from 'node:path';
import {promisify} from 'node:util';
import {SessionManager,SettingsManager,ProjectTrustStore,hasTrustRequiringProjectResources,parseSessionEntries,CURRENT_SESSION_VERSION,sessionEntryToContextMessages} from '@earendil-works/pi-coding-agent';
import type {SessionEntry,FileEntry} from '@earendil-works/pi-coding-agent';
import type {Workspace,SessionInfo,SessionPreview,Directory,TranscriptMessage,TreeNode,FilePage,FileContent,FileKind,ResolvedFileInfo,WorkspaceDiff,DiffEntry,DiffFileStatus} from '@pi-webui/sdk/protocol';
const execFileAsync=promisify(execFile);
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
  register(path:string){
    const cwd=resolve(path);const id=identity(cwd);
    const ws:Workspace={id,cwd,name:basename(cwd)||cwd,sessionDir:this.resolveSessionDir(cwd),trusted:this.effectiveTrust(cwd),needsTrust:hasTrustRequiringProjectResources(cwd)};
    this.workspaces.set(id,ws);return ws;
  }
  async browse(path?:string):Promise<Directory>{
    const current=await this.checkPath(path??this.initialCwd);const entries=await readdir(current,{withFileTypes:true});
    const projectMarkers=['.git','.pi','AGENTS.md','package.json','pyproject.toml','Cargo.toml','go.mod','pom.xml','README.md','Makefile'];
    const skipAtRoot=current==='/'?new Set(['proc','sys','dev','lost+found']):undefined;
    const subdirs=entries.filter(d=>d.isDirectory()&&!d.name.startsWith('.')&&!skipAtRoot?.has(d.name)).sort((a,b)=>a.name.localeCompare(b.name));
    const directories=await Promise.all(subdirs.map(async d=>{
      const subPath=join(current,d.name);
      let sessionCount=0;
      try{const sdir=this.resolveSessionDir(subPath);if(existsSync(sdir))sessionCount=(await readdir(sdir)).filter(f=>f.endsWith('.jsonl')).length;}catch{}
      const isProject=sessionCount>0||['.git','.pi','AGENTS.md','package.json','pyproject.toml','Cargo.toml','go.mod','pom.xml'].some(m=>existsSync(join(subPath,m)));
      return{name:d.name,path:subPath,...(isProject?{isProject}:{}),...(sessionCount>0?{sessionCount}:{})};
    }));
    const files:( {name:string;size:number} )[]=[];
    for(const f of entries.filter(d=>d.isFile()&&!['.DS_Store'].includes(d.name)).sort((a,b)=>a.name.localeCompare(b.name)).slice(0,50)){
      try{const s=await stat(join(current,f.name));files.push({name:f.name,size:s.size});}catch{}
    }
    const markers=projectMarkers.filter(m=>existsSync(join(current,m)));
    let sessionCount=0;let latestSessionAt:string|undefined;
    try{
      const sdir=this.resolveSessionDir(current);
      if(existsSync(sdir)){
        const sessions=await SessionManager.list(current,sdir);
        sessionCount=sessions.length;
        for(const s of sessions){const iso=s.modified.toISOString();if(!latestSessionAt||iso>latestSessionAt)latestSessionAt=iso;}
      }
    }catch{}
    let readmeSnippet:string|undefined;
    for(const docName of ['README.md','readme.md','AGENTS.md']){
      const docPath=join(current,docName);
      if(!existsSync(docPath))continue;
      try{
        const fh=await openFile(docPath,'r');
        try{
          const buf=Buffer.alloc(1024);
          const {bytesRead}=await fh.read(buf,0,buf.length,0);
          const text=buf.toString('utf8',0,bytesRead).trim();
          if(text){readmeSnippet=text.length>=1024?text.slice(0,900)+'…':text;break;}
        }finally{await fh.close();}
      }catch{}
    }
    return{
      path:current,
      parent:this.roots.some(r=>inside(r,dirname(current)))&&dirname(current)!==current?dirname(current):null,
      directories,
      files,
      roots:this.roots,
      preview:{sessionCount,latestSessionAt,isGitRepo:existsSync(join(current,'.git')),hasPiConfig:existsSync(join(current,'.pi'))||existsSync(join(current,'AGENTS.md')),markers,readmeSnippet},
    };
  }
  async matchDirectory(name:string, entries:string[]=[], hintPath?:string):Promise<string[]>{
    const target=name.trim();
    if(!target||target.includes('/')||target.includes('\\')||target==='.'||target==='..')return[];
    const sample=entries.filter(e=>typeof e==='string'&&e&&!e.includes('/')&&!e.includes('\\')).slice(0,40);
    const seen=new Set<string>();
    const scored:{path:string;score:number;depth:number}[]=[];
    const minMatch=sample.length===0?0:Math.min(sample.length,sample.length<=3?sample.length:3);
    const scoreDir=async(dirPath:string, depth:number)=>{
      try{
        const actual=await this.checkPath(dirPath);
        if(seen.has(actual))return;
        seen.add(actual);
        if(basename(actual)!==target)return;
        if(sample.length===0){scored.push({path:actual,score:1,depth});return;}
        const children=new Set(await readdir(actual));
        let hits=0;
        for(const entry of sample)if(children.has(entry))hits++;
        if(hits>=minMatch)scored.push({path:actual,score:hits/sample.length,depth});
      }catch{}
    };
    const directCandidates=[
      ...(hintPath?[hintPath,join(hintPath,target),join(dirname(hintPath),target)]:[]),
      this.initialCwd,join(this.initialCwd,target),join(dirname(this.initialCwd),target),
      ...this.store.value.recent,
      ...this.store.value.recent.map(r=>join(r,target)),
      ...this.roots.map(r=>join(r,target)),
    ];
    for(const c of directCandidates)await scoreDir(c,0);
    if(scored.some(s=>s.score===1)){
      return scored.sort((a,b)=>b.score-a.score||a.depth-b.depth).slice(0,5).map(s=>s.path);
    }
    const skip=new Set(['node_modules','.git','.cache','.npm','.nvm','.local','.ssh','.aws','.gnupg','proc','sys','dev','usr','var','lib','lib64','bin','sbin','boot','lost+found']);
    const queue:{dir:string;depth:number}[]=[];
    const queued=new Set<string>();
    const enqueue=async(p:string, depth:number)=>{
      try{
        const actual=await this.checkPath(p);
        if(queued.has(actual))return;
        queued.add(actual);
        queue.push({dir:actual,depth});
      }catch{}
    };
    const seedRoots:string[]=[];
    if(hintPath)seedRoots.push(hintPath,dirname(hintPath));
    seedRoots.push(this.initialCwd,dirname(this.initialCwd));
    for(const r of this.store.value.recent)seedRoots.push(r,dirname(r));
    for(const r of this.roots){
      if(r==='/'){
        try{
          for(const d of await readdir('/',{withFileTypes:true})){
            if(d.isDirectory()&&!d.name.startsWith('.')&&!skip.has(d.name))seedRoots.push(join('/',d.name));
          }
        }catch{}
      }else seedRoots.push(r);
    }
    for(const r of seedRoots)await enqueue(r,0);
    let visited=0;
    while(queue.length&&visited<1600){
      const next=queue.shift()!;
      visited++;
      await scoreDir(next.dir,next.depth);
      if(next.depth>=4)continue;
      try{
        for(const d of await readdir(next.dir,{withFileTypes:true})){
          if(!d.isDirectory()||d.name.startsWith('.')||skip.has(d.name))continue;
          const child=join(next.dir,d.name);
          if(d.name===target)await scoreDir(child,next.depth+1);
          if(next.depth+1<4&&!queued.has(child)){queued.add(child);queue.push({dir:child,depth:next.depth+1});}
        }
      }catch{}
    }
    return scored.sort((a,b)=>b.score-a.score||a.depth-b.depth).slice(0,5).map(s=>s.path);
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
  async recent(){
    const result:Workspace[]=[];const seen=new Set<string>();
    const add=async(rawPath:string)=>{
      try{
        const cwd=await this.checkPath(rawPath);
        if(seen.has(cwd))return;
        seen.add(cwd);
        const ws:Workspace={id:identity(cwd),cwd,name:basename(cwd)||cwd,sessionDir:this.resolveSessionDir(cwd),trusted:this.effectiveTrust(cwd),needsTrust:hasTrustRequiringProjectResources(cwd)};
        this.workspaces.set(ws.id,ws);result.push(ws);
      }catch{}
    };
    for(const cwd of this.store.value.recent)await add(cwd);
    try{
      const sessions=await this.list();
      for(const s of sessions){
        if(result.length>=30)break;
        if(s.cwd)await add(s.cwd);
      }
    }catch{}
    return result;
  }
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
  private assertSafePath(ws:Workspace,rawPath:string){
    const resolved=resolve(ws.cwd,rawPath);assert(inside(ws.cwd,resolved),'PATH_OUTSIDE_WORKSPACE','File is outside this workspace.',403);
    const components=relative(ws.cwd,resolved).split(sep);assert(!components.some(p=>['.ssh','.aws','.gnupg','.codex'].includes(p))&&!inside(this.agentDir,resolved)&&!inside(this.stateDir,resolved),'PRIVATE_PATH','This path is not exposed by the file browser.',403);
    return{resolved,rel:relative(ws.cwd,resolved)};
  }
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
  private fileMeta(path:string):{mimeType:string;kind:FileKind;binary:boolean}{
    const ext=path.split('.').pop()?.toLowerCase()??'';
    const images:Record<string,string>={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',svg:'image/svg+xml',bmp:'image/bmp',ico:'image/x-icon',avif:'image/avif'};
    const audio:Record<string,string>={mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',oga:'audio/ogg',m4a:'audio/mp4',aac:'audio/aac',flac:'audio/flac',opus:'audio/opus',weba:'audio/webm'};
    const video:Record<string,string>={mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',mov:'video/quicktime',ogv:'video/ogg',mkv:'video/x-matroska'};
    if(images[ext])return{mimeType:images[ext],kind:'image',binary:ext!=='svg'};
    if(audio[ext])return{mimeType:audio[ext],kind:'audio',binary:true};
    if(video[ext])return{mimeType:video[ext],kind:'video',binary:true};
    if(ext==='pdf')return{mimeType:'application/pdf',kind:'pdf',binary:true};
    const archives=new Set(['zip','gz','tar','tgz','7z','rar','bz2','xz','woff','woff2','ttf','otf','eot','exe','dll','so','dylib','wasm','bin','sqlite','db','pyc','doc','docx','xls','xlsx','ppt','pptx']);
    if(archives.has(ext))return{mimeType:'application/octet-stream',kind:'binary',binary:true};
    return{mimeType:'text/plain',kind:'text',binary:false};
  }
  async readFile(workspaceId:string,path:string):Promise<FileContent>{
    const{full,rel}=await this.filePath(workspaceId,path);const s=await stat(full);assert(s.isFile(),'NOT_A_FILE','Select a file.');
    const{mimeType,binary}=this.fileMeta(full);
    const downloadUrl='/api/v1/download?workspaceId='+workspaceId+'&path='+encodeURIComponent(rel);
    const content=s.size<2*1024*1024&&!binary?readFileSync(full,'utf8'):undefined;
    return{path:rel,mimeType,size:s.size,content:content?.includes('\u0000')?undefined:content?.slice(0,200000),truncated:(content?.length??0)>200000,downloadUrl};
  }
  async resolveFiles(workspaceId:string,paths:string[]):Promise<ResolvedFileInfo[]>{
    const out:ResolvedFileInfo[]=[];const seen=new Set<string>();
    for(const raw of paths.slice(0,60)){
      if(typeof raw!=='string')continue;
      let candidate=raw.trim();if(!candidate||seen.has(candidate))continue;seen.add(candidate);
      if(/^file:\/\//i.test(candidate)){try{candidate=decodeURIComponent(new URL(candidate).pathname);}catch{continue;}}
      candidate=candidate.split(/[?#]/)[0];
      if(!candidate)continue;
      try{
        const{full,rel}=await this.filePath(workspaceId,candidate);
        const s=await stat(full);if(!s.isFile())continue;
        const meta=this.fileMeta(full);
        let kind:FileKind=meta.kind;let mimeType=meta.mimeType;
        if(kind==='text'&&s.size<=512*1024){try{if(readFileSync(full).subarray(0,4096).includes(0)){kind='binary';mimeType='application/octet-stream';}}catch{}}
        const baseUrl='/api/v1/download?workspaceId='+encodeURIComponent(workspaceId)+'&path='+encodeURIComponent(rel);
        out.push({requested:raw,path:rel,name:basename(full),mimeType,kind,size:s.size,downloadUrl:baseUrl,inlineUrl:baseUrl+'&inline=1'});
      }catch{}
    }
    return out;
  }
  private async gitRun(cwd:string,args:string[]){
    const{stdout}=await execFileAsync('git',args,{cwd,timeout:4000,maxBuffer:4*1024*1024,encoding:'utf8'});
    return stdout;
  }
  async diff(workspaceId:string,path?:string):Promise<WorkspaceDiff>{
    const ws=this.getWorkspace(workspaceId);
    let targetRel='';
    if(path){
      const safe=this.assertSafePath(ws,path);targetRel=safe.rel;
      if(existsSync(safe.resolved)){const real=await realpath(safe.resolved);assert(inside(ws.cwd,real),'PATH_OUTSIDE_WORKSPACE','File is outside this workspace.',403);}
    }
    let gitRoot='';
    try{gitRoot=await realpath((await this.gitRun(ws.cwd,['rev-parse','--show-toplevel'])).trim());}catch{return{gitAvailable:false,files:[]};}
    let branch='';
    try{branch=(await this.gitRun(ws.cwd,['branch','--show-current'])).trim()||(await this.gitRun(ws.cwd,['rev-parse','--short','HEAD'])).trim();}catch{}
    let hasHead=false;
    try{await this.gitRun(ws.cwd,['rev-parse','--verify','HEAD']);hasHead=true;}catch{}
    const statusArgs=['-c','core.quotePath=false','status','--porcelain=v1','-z','-uall'];
    if(targetRel)statusArgs.push('--',targetRel);
    let statusRaw='';
    try{statusRaw=await this.gitRun(ws.cwd,statusArgs);}catch{return{gitAvailable:false,files:[]};}
    const tokens=statusRaw.split('\0').filter(Boolean);
    interface RawItem{xy:string;path:string;oldPath?:string;abs:string}
    const items:RawItem[]=[];
    for(let i=0;i<tokens.length;i++){
      const token=tokens[i];const xy=token.slice(0,2);const fileToken=token.slice(3);
      let oldToken:string|undefined;
      if((xy[0]==='R'||xy[0]==='C'||xy[1]==='R'||xy[1]==='C')&&i+1<tokens.length)oldToken=tokens[++i];
      const abs=resolve(gitRoot,fileToken);const rel=relative(ws.cwd,abs);
      if(!inside(ws.cwd,abs))continue;
      const parts=rel.split(sep);
      if(parts.some(p=>['.ssh','.aws','.gnupg','.codex'].includes(p))||inside(this.agentDir,abs)||inside(this.stateDir,abs))continue;
      const oldRel=oldToken?relative(ws.cwd,resolve(gitRoot,oldToken)):undefined;
      items.push({xy,path:rel,oldPath:oldRel,abs});
    }
    const maxFiles=targetRel?1:60;const truncatedList=items.length>maxFiles;const limited=items.slice(0,maxFiles);
    const countChanges=(patch:string)=>{let additions=0,deletions=0;for(const line of patch.split('\n')){if(line.startsWith('+')&&!line.startsWith('+++ '))additions++;else if(line.startsWith('-')&&!line.startsWith('--- '))deletions++;}return{additions,deletions};};
    const files:DiffEntry[]=[];
    for(const item of limited){
      const x=item.xy[0],y=item.xy[1];
      let status:DiffFileStatus='modified';
      if(item.xy==='??')status='untracked';
      else if(x==='D'||y==='D')status='deleted';
      else if(x==='R'||y==='R')status='renamed';
      else if(x==='A'||y==='A')status='added';
      const staged=x!==' '&&x!=='?';
      let patch='';let truncated=false;
      if(status==='untracked'){
        try{
          const s=await stat(item.abs);
          if(s.isFile()&&s.size<=256*1024){
            const text=readFileSync(item.abs,'utf8');
            if(!text.includes('\u0000')){
              const lines=text.replace(/\r\n/g,'\n').split('\n');
              if(lines.length>1&&lines[lines.length-1]==='')lines.pop();
              patch=[`diff --git a/${item.path} b/${item.path}`,'new file mode 100644','--- /dev/null',`+++ b/${item.path}`,`@@ -0,0 +1,${lines.length} @@`,...lines.map(l=>'+'+l)].join('\n');
            }
          }
        }catch{}
      }else{
        try{
          if(hasHead){
            patch=await this.gitRun(gitRoot,['diff','--no-color','HEAD','--',relative(gitRoot,item.abs)]);
          }else{
            const a=await this.gitRun(gitRoot,['diff','--no-color','--cached','--',relative(gitRoot,item.abs)]).catch(()=>'');
            const b=await this.gitRun(gitRoot,['diff','--no-color','--',relative(gitRoot,item.abs)]).catch(()=>'');
            patch=[a,b].filter(Boolean).join('\n');
          }
        }catch{}
      }
      if(patch.length>120000){patch=patch.slice(0,120000);truncated=true;}
      const{additions,deletions}=countChanges(patch);
      files.push({path:item.path,...(item.oldPath?{oldPath:item.oldPath}:{}),status,staged,additions,deletions,patch,truncated});
    }
    return{gitAvailable:true,branch:branch||undefined,files,truncated:truncatedList};
  }
}
