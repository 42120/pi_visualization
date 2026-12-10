import {createServer as createHttpServer,type IncomingMessage,type ServerResponse} from 'node:http';
import {createServer as createHttpsServer} from 'node:https';
import {readFileSync,existsSync,createReadStream,unlinkSync,statSync} from 'node:fs';
import {open,readdir,realpath} from 'node:fs/promises';
import {homedir,hostname} from 'node:os';
import {resolve,join,dirname,extname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {WebSocketServer,WebSocket} from 'ws';
import {VERSION} from '@earendil-works/pi-coding-agent';
import type {Scope,Receipt,HostEvent,OpenSessionInput,ConfigurationSaveInput,HostNetworkConfig,HostNetworkStatus} from '@pi-webui/sdk/protocol';
import {Catalog,inside} from '../catalog/index.js';
import {RuntimeManager} from '../runtime/manager.js';
import {Resources} from '../resources/index.js';
import {Configuration} from '../configuration/index.js';
import {Auth} from './auth.js';
import {Store} from './store.js';
import {ApiError,assert,errorMessage} from './errors.js';

export interface StartServerOptions { cwd?:string; agentDir?:string; stateDir?:string; roots?:string[]; sessionDir?:string; historyLocations?:string[]; extensions?:string[]; userResourceDirs?:string[]; host?:string; port?:number; token?:string; allowedOrigins?:string[]; tls?:{cert:string;key:string}; allowInsecure?:boolean; publicDir?:string }
async function discoverSessionCwds(agentDir:string, extraDirs:string[]=[]):Promise<string[]>{
  const dirs=new Set<string>(extraDirs.map(p=>resolve(p)));
  const sessionsBase=join(agentDir,'sessions');
  try{
    for(const entry of await readdir(sessionsBase,{withFileTypes:true})){
      if(entry.isDirectory())dirs.add(join(sessionsBase,entry.name));
    }
  }catch{}
  const cwds:string[]=[];
  for(const dir of dirs){
    try{
      const files=(await readdir(dir)).filter(f=>f.endsWith('.jsonl')).slice(0,1);
      for(const file of files){
        const fh=await open(join(dir,file),'r');
        try{
          const buf=Buffer.alloc(4096);
          const {bytesRead}=await fh.read(buf,0,buf.length,0);
          const firstLine=buf.toString('utf8',0,bytesRead).split('\n',1)[0]?.trim();
          if(!firstLine)continue;
          const header=JSON.parse(firstLine) as {type?:string;cwd?:string};
          if(header.type==='session'&&typeof header.cwd==='string'&&header.cwd)cwds.push(header.cwd);
        }finally{await fh.close();}
      }
    }catch{}
  }
  return cwds;
}
async function resolveDefaultRoots(cwd:string, agentDir:string, stateDir:string, homeDir:string, extraHistoryDirs:string[]=[]):Promise<string[]>{
  const blockedParents=new Set(['/','/etc','/usr','/var','/bin','/sbin','/lib','/lib64','/proc','/sys','/dev','/boot','/root','/tmp','/home','/mnt','/media','/opt']);
  const candidates:string[]=[homeDir,dirname(cwd),cwd];
  const external:string[]=[];
  try{
    const prefs=JSON.parse(readFileSync(join(stateDir,'preferences.json'),'utf8')) as {recent?:unknown};
    if(Array.isArray(prefs.recent))for(const p of prefs.recent)if(typeof p==='string'&&p)external.push(p);
  }catch{}
  external.push(...await discoverSessionCwds(agentDir,extraHistoryDirs));
  for(const raw of external){
    candidates.push(raw);
    try{
      const actual=await realpath(resolve(raw));
      if(!inside(homeDir,actual)){
        const parent1=dirname(actual);
        const parent2=dirname(parent1);
        if(!blockedParents.has(parent2))candidates.push(parent2);
        else if(!blockedParents.has(parent1))candidates.push(parent1);
      }
    }catch{}
  }
  const resolved:string[]=[];
  for(const raw of candidates){
    try{
      const actual=await realpath(resolve(raw));
      if(!resolved.some(existing=>inside(existing,actual)))resolved.push(actual);
    }catch{}
  }
  return resolved;
}
export async function startServer(options:StartServerOptions={}){
  const cwd=await realpath(resolve(options.cwd??process.cwd()));
  const homeDir=await realpath(homedir()).catch(()=>homedir());
  const agentDir=resolve(options.agentDir??process.env.PI_CODING_AGENT_DIR??join(homedir(),'.pi','agent'));
  const stateDir=resolve(options.stateDir??join(process.env.XDG_STATE_HOME??join(homedir(),'.local','state'),'pi-webui'));
  const roots=options.roots
    ? await Promise.all(options.roots.map(p=>realpath(resolve(p))))
    : await resolveDefaultRoots(cwd,agentDir,stateDir,homeDir,[...(options.historyLocations??[]),...(options.sessionDir?[options.sessionDir]:[])]);
  const host=options.host??'127.0.0.1';
  const loopback=['127.0.0.1','::1','localhost'].includes(host);
  assert(loopback||options.tls||options.allowInsecure,'TLS_REQUIRED','Remote binding requires TLS, or explicit --allow-insecure for a private encrypted network.');
  const auth=new Auth(stateDir,options.token);
  const hostStore=new Store<HostNetworkConfig>(stateDir,'host.json',{host,port:options.port??4317,allowInsecure:Boolean(options.allowInsecure),allowedOrigins:[...(options.allowedOrigins??[])],...(options.tls?{tlsCert:options.tls.cert,tlsKey:options.tls.key}:{})});
  const liveAllowedOrigins=new Set(options.allowedOrigins??[]);
  const catalog=new Catalog(agentDir,[...new Set(roots)],cwd,stateDir,options.sessionDir,options.historyLocations);
  if(cwd!==homeDir)await catalog.open(cwd);
  else catalog.register(cwd);
  const resources=new Resources(catalog,options.userResourceDirs);
  const resolvedExtensions=options.extensions?.map(p=>resolve(p))??[];
  const configuration=new Configuration(catalog,resolvedExtensions);
  const runtimes=new RuntimeManager(catalog,resolvedExtensions,resources.userDirs);
  const publicDir=resolve(options.publicDir??fileURLToPath(new URL('../public/',import.meta.url)));
  const journals=new Map<string,{signature:string;promise:Promise<Receipt>}>();
  const ws=new WebSocketServer({noServer:true,maxPayload:1024*1024});
  const wsDevices=new Map<WebSocket,string>();
  function originAllowed(req:IncomingMessage){if(!req.headers.origin)return true;return req.headers.origin===(options.tls?'https:':'http:')+'//'+req.headers.host||liveAllowedOrigins.has(req.headers.origin);}
  function json(res:ServerResponse,status:number,value:unknown){res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'});res.end(JSON.stringify(value));}
  async function body(req:IncomingMessage){let size=0;const buffers:Buffer[]=[];for await(const chunk of req){size+=chunk.length;assert(size<=16*1024*1024,'BODY_TOO_LARGE','Request exceeds 16 MB.',413);buffers.push(chunk);}try{return JSON.parse(Buffer.concat(buffers).toString('utf8')||'{}') as Record<string,unknown>;}catch{throw new ApiError('INVALID_JSON','Request body must be valid JSON.');}}
  const string=(value:unknown,name:string)=>{assert(typeof value==='string'&&value.length<200000,'INVALID_ARGUMENT','Invalid '+name);return value;};
  async function handler(req:IncomingMessage,res:ServerResponse){
    res.setHeader('x-content-type-options','nosniff');res.setHeader('referrer-policy','no-referrer');res.setHeader('x-frame-options','DENY');
    try{
      const url=new URL(req.url??'/','http://localhost');const path=url.pathname;const method=req.method??'GET';
      if(path==='/health'){json(res,200,{status:'ok',version:'0.1.0'});return;}
      if(path.startsWith('/api/')){
        assert(originAllowed(req),'ORIGIN_DENIED','Origin is not authorized.',403);
        if(req.headers.origin&&liveAllowedOrigins.has(req.headers.origin)){res.setHeader('access-control-allow-origin',req.headers.origin);res.setHeader('access-control-allow-credentials','true');res.setHeader('vary','Origin');}
        if(method==='OPTIONS'){res.setHeader('access-control-allow-methods','GET, POST, DELETE, OPTIONS');res.setHeader('access-control-allow-headers','authorization, content-type');res.writeHead(204);res.end();return;}
        if(path==='/api/v1/auth/methods'&&method==='GET'){json(res,200,auth.methods());return;}
        if(path==='/api/v1/connect'&&method==='POST'){
          const input=await body(req);
          const connected=typeof input.password==='string'&&input.password.length>0
            ?auth.connectWithPassword(input.password,typeof input.totp==='string'?input.totp:undefined,String(input.name??'Browser'),req.socket.remoteAddress??'unknown')
            :auth.connect(string(input.credential,'connection key'),String(input.name??'Browser'),req.socket.remoteAddress??'unknown');
          res.setHeader('set-cookie',auth.cookieName+'='+connected.token+'; HttpOnly; SameSite=Strict; Path=/; Max-Age=15552000'+(options.tls?'; Secure':''));json(res,200,connected);return;
        }
        const device=auth.authenticate(req);auth.require(device,'read');
        const parts=path.slice('/api/v1/'.length).split('/');
        if(parts[0]==='logout'&&method==='POST'){auth.revoke(device.id);for(const[s,id]of wsDevices)if(id===device.id)s.close(4001,'Device disconnected');res.setHeader('set-cookie',auth.cookieName+'=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');json(res,200,{});return;}
        if(parts[0]==='host'&&parts[1]==='network'){
          auth.require(device,'admin');
          const statusOf=():HostNetworkStatus=>{
            const cfg=hostStore.value;
            const addr=server.address();
            const activePort=addr&&typeof addr==='object'?addr.port:(options.port??4317);
            const activeUrl=(options.tls?'https:':'http:')+'//'+(host.includes(':')?'['+host+']':host)+':'+activePort;
            const active={url:activeUrl,host,port:activePort,tls:Boolean(options.tls),allowInsecure:Boolean(options.allowInsecure),allowedOrigins:[...liveAllowedOrigins]};
            const restartRequired=cfg.host!==host||cfg.port!==activePort||cfg.allowInsecure!==Boolean(options.allowInsecure)||(cfg.tlsCert??'')!==(options.tls?.cert??'')||(cfg.tlsKey??'')!==(options.tls?.key??'');
            return{config:cfg,active,restartRequired};
          };
          if(method==='GET'){json(res,200,statusOf());return;}
          if(method==='POST'){
            const input=await body(req);const current=hostStore.value;
            const nextHost=input.host!==undefined?string(input.host,'host').trim():current.host;
            assert(nextHost.length>0&&!/\s/.test(nextHost),'INVALID_HOST','Enter a valid listen host or IP address.');
            const nextPort=input.port!==undefined?Number(input.port):current.port;
            assert(Number.isInteger(nextPort)&&nextPort>=0&&nextPort<=65535,'INVALID_PORT','Port must be an integer between 0 and 65535.');
            const nextInsecure=input.allowInsecure!==undefined?Boolean(input.allowInsecure):current.allowInsecure;
            const nextOrigins=input.allowedOrigins!==undefined?(assert(Array.isArray(input.allowedOrigins),'INVALID_ORIGIN','Allowed origins must be an array.'),input.allowedOrigins.map(o=>String(o).trim()).filter(Boolean)):current.allowedOrigins;
            for(const origin of nextOrigins){assert(/^https?:\/\/[^\s/$.?#].[^\s]*$/.test(origin),'INVALID_ORIGIN','Invalid origin URL: '+origin);}
            const nextTlsCert=input.tlsCert!==undefined?String(input.tlsCert).trim():(current.tlsCert??'');
            const nextTlsKey=input.tlsKey!==undefined?String(input.tlsKey).trim():(current.tlsKey??'');
            assert(Boolean(nextTlsCert)===Boolean(nextTlsKey),'INVALID_TLS','Provide both TLS certificate and private key paths.');
            if(nextTlsCert){assert(existsSync(nextTlsCert)&&existsSync(nextTlsKey),'INVALID_TLS','TLS certificate or key file does not exist on the host.');}
            const nextLoopback=['127.0.0.1','::1','localhost'].includes(nextHost);
            assert(nextLoopback||Boolean(nextTlsCert)||nextInsecure,'TLS_REQUIRED','Remote binding requires TLS, or explicit allow-insecure for a private encrypted network.');
            hostStore.value={host:nextHost,port:nextPort,allowInsecure:nextInsecure,allowedOrigins:nextOrigins,...(nextTlsCert?{tlsCert:nextTlsCert,tlsKey:nextTlsKey}:{})};
            hostStore.save();
            liveAllowedOrigins.clear();for(const origin of nextOrigins)liveAllowedOrigins.add(origin);
            json(res,200,statusOf());return;
          }
        }
        if(parts[0]==='auth'){
          auth.require(device,'admin');
          if(parts[1]==='security'&&method==='GET'){json(res,200,auth.security());return;}
          if(parts[1]==='password'&&method==='POST'){const input=await body(req);const newPassword=input.newPassword===undefined?'':string(input.newPassword,'password');const currentPassword=input.currentPassword===undefined?undefined:string(input.currentPassword,'current password');json(res,200,auth.setPassword(newPassword,currentPassword));return;}
          if(parts[1]==='totp'){
            if(parts[2]==='setup'&&method==='POST'){json(res,200,auth.setupTotp(hostname()));return;}
            if(parts[2]==='verify'&&method==='POST'){const input=await body(req);json(res,200,auth.verifyTotp(string(input.code,'TOTP code')));return;}
            if(parts[2]==='disable'&&method==='POST'){json(res,200,auth.disableTotp());return;}
          }
          if(parts[1]==='keys'){
            if(method==='POST'&&!parts[2]){const input=await body(req);assert(Array.isArray(input.scopes),'INVALID_SCOPE','Select key permissions.');json(res,201,auth.createKey(String(input.name??'API Key'),input.scopes as Scope[]));return;}
            if(method==='DELETE'&&parts[2]){auth.revokeKey(parts[2]);for(const[s,id]of wsDevices)if(id==='key:'+parts[2])s.close(4001,'API key revoked');json(res,200,{});return;}
          }
        }
        if(parts[0]==='host'&&!parts[1]&&method==='GET'){json(res,200,{protocolVersion:1,hostId:auth.hostId,name:hostname(),version:'0.1.0',piVersion:VERSION,initialCwd:cwd,homeDir,agentDir,roots:catalog.roots,device,runtimes:runtimes.summaries(),historyLocations:[join(agentDir,'sessions'),...(options.historyLocations??[]),...(options.sessionDir?[options.sessionDir]:[])]});return;}
        if(parts[0]==='preferences'){if(method==='POST'){auth.require(device,'operate');const input=await body(req);assert(input.settings&&typeof input.settings==='object'&&!Array.isArray(input.settings),'INVALID_ARGUMENT','Settings must be an object');catalog.savePreferences(input.settings as Record<string,unknown>);}json(res,200,{...catalog.preferences(),recent:await catalog.recent()});return;}
        if(parts[0]==='directories'&&method==='GET'){json(res,200,await catalog.browse(url.searchParams.get('path')??undefined));return;}
        if(parts[0]==='workspaces'){if(method==='POST'){const input=await body(req);json(res,200,await catalog.open(string(input.path,'directory')));}else json(res,200,await catalog.recent());return;}
        if(parts[0]==='configuration'){
          const input=method==='POST'?await body(req):{};
          const workspaceId=string(input.workspaceId??url.searchParams.get('workspaceId'),'workspace');
          if(method==='GET'){json(res,200,await configuration.inspect(workspaceId));return;}
          if(method==='POST'){
            auth.require(device,'admin');
            if(parts[1]==='key'){json(res,200,await configuration.setKey(workspaceId,string(input.provider,'provider'),string(input.key,'key')));return;}
            if(parts[1]==='extensions'){assert(typeof input.enabled==='boolean','INVALID_ARGUMENT','Enabled must be a boolean.');json(res,200,await configuration.setExtensionEnabled(workspaceId,string(input.path,'extension path'),input.enabled));return;}
            assert(input.model===undefined||typeof input.model==='string','INVALID_MODEL','Model must be a string.');assert(input.thinking===undefined||typeof input.thinking==='string','INVALID_THINKING','Thinking must be a string.');
            json(res,200,await configuration.save(workspaceId,input as ConfigurationSaveInput));return;
          }
        }
        if(parts[0]==='sessions'&&method==='POST'&&parts[1]){
          auth.require(device,'operate');const input=await body(req);const name=string(input.name,'session name');
          assert(name.trim().length>0&&name.length<=200&&!/[\x00-\x1f]/.test(name),'INVALID_NAME','Enter a session name under 200 characters.');
          const active=[...runtimes.runtimes.values()].find(runtime=>runtime.snapshot.sessionRef===parts[1]);
          if(active){await active.call('name',{name});json(res,200,(await catalog.preview(parts[1])).session);}
          else json(res,200,await catalog.rename(parts[1],name,input.modified===undefined?undefined:string(input.modified,'modified time')));return;
        }
        if(parts[0]==='sessions'&&method==='GET'){
          if(parts[1])json(res,200,await catalog.preview(parts[1]));
          else{const list=await catalog.list(url.searchParams.get('workspaceId')||undefined,url.searchParams.get('q')??'');json(res,200,list.map(s=>({...s,runtimeId:runtimes.summaries().find(r=>r.sessionRef===s.ref)?.id})));}return;
        }
        if(parts[0]==='resources'){
          auth.require(device,'admin');
          const input=method==='POST'?await body(req):{};
          const workspaceId=string(input.workspaceId??url.searchParams.get('workspaceId'),'workspace');
          if(method==='GET'&&!parts[1]){
            const runtimeId=url.searchParams.get('runtimeId')??undefined;
            const runtime=runtimeId?runtimes.get(runtimeId):undefined;
            assert(!runtime||runtime.snapshot.cwd===catalog.getWorkspace(workspaceId).cwd,'RESOURCE_WORKSPACE_MISMATCH','Session belongs to another workspace.',409);
            if(!runtime)resources.clearLoaded(workspaceId);
            json(res,200,await resources.list(workspaceId,runtime?.snapshot.resources,runtimeId));return;
          }
          if(method==='POST'&&parts[1]==='skills'&&parts.length===2){json(res,201,await resources.createSkill(workspaceId,string(input.sourceId,'source'),string(input.name,'skill name')));return;}
          if(method==='GET'&&parts.length===2){json(res,200,await resources.read(workspaceId,parts[1]));return;}
          if(method==='GET'&&parts[2]==='versions'){json(res,200,await resources.versions(workspaceId,parts[1]));return;}
          if(method==='POST'&&parts.length===2){assert(typeof input.content==='string','INVALID_RESOURCE','Content must be Markdown text.');json(res,200,await resources.save(workspaceId,parts[1],input.content,string(input.revision,'revision')));return;}
          if(method==='POST'&&parts[2]==='enabled'){assert(typeof input.enabled==='boolean','INVALID_ARGUMENT','Enabled must be a boolean.');json(res,200,await resources.setEnabled(workspaceId,parts[1],input.enabled));return;}
          if(method==='POST'&&parts[2]==='restore'){json(res,200,await resources.restore(workspaceId,parts[1],string(input.versionId,'version'),string(input.revision,'revision')));return;}
          throw new ApiError('NOT_FOUND','Resource route not found.',404);
        }
        if(parts[0]==='runtimes'){
          if(method==='POST'&&!parts[1]){auth.require(device,'operate');const input=await body(req);assert(input.trust===undefined||typeof input.trust==='boolean','INVALID_ARGUMENT','Trust must be a boolean');assert(input.model===undefined||typeof input.model==='string'&&input.model.length<2048,'INVALID_MODEL','Invalid model selection.');assert(input.thinking===undefined||['off','minimal','low','medium','high','xhigh','max'].includes(String(input.thinking)),'INVALID_THINKING','Invalid thinking selection.');json(res,202,await runtimes.open(input as OpenSessionInput));return;}
          const runtime=runtimes.get(parts[1]);
          if(parts.length===2){
            if(method==='DELETE'){auth.require(device,'operate');await runtimes.release(parts[1]);json(res,200,{});}else json(res,200,runtime.snapshot);return;
          }
          if(parts[2]==='auth'){auth.require(device,'admin');json(res,200,await runtime.call('auth'));return;}
          if(parts[2]==='export'&&method==='GET'){const exported=await runtime.call('exportHtml',{},30000) as {path:string};res.writeHead(200,{'content-type':'text/html; charset=utf-8','content-disposition':'attachment; filename="pi-session-'+(runtime.snapshot.sessionId||runtime.id)+'.html"','content-security-policy':"sandbox; default-src 'none'",'cache-control':'no-store'});const stream=createReadStream(exported.path);stream.on('close',()=>{try{unlinkSync(exported.path);}catch{}});stream.on('error',()=>{try{unlinkSync(exported.path);}catch{}res.destroy();});stream.pipe(res);return;}
          if(parts[2]==='interactions'&&method==='POST'){auth.require(device,'approve');const input=await body(req);if(input.key!==undefined){assert(typeof input.key==='string'&&input.key.length>0&&input.key.length<=32,'INVALID_ARGUMENT','Invalid key input');json(res,200,await runtime.call('respond',{id:parts[3],key:input.key}));return;}assert(input.value===undefined||typeof input.value==='string'||typeof input.value==='boolean','INVALID_ARGUMENT','Invalid response');json(res,200,await runtime.call('respond',{id:parts[3],value:input.value}));return;}
          if(parts[2]==='commands'){
            auth.require(device,'operate');
            if(method==='GET'){const key=device.id+':'+parts[1]+':'+parts[3];const record=journals.get(key);assert(record,'COMMAND_NOT_FOUND','Unknown command outcome.',404);json(res,200,await record.promise);return;}
            const input=await body(req);const action=string(input.action,'operation');const requestId=string(input.requestId,'request ID');
            assert(['prompt','abort','clearQueue','bash','abortBash','model','cycleModel','thinking','cycleThinking','setTools','autoCompact','autoRetry','abortRetry','steeringMode','followUpMode','cacheWarming','name','label','compact','tree','fork','clone','newSession','reload','apiKey','login','logout','regenerate','edit'].includes(action),'UNKNOWN_OPERATION','Unsupported operation');
            if(['apiKey','login','logout'].includes(action))auth.require(device,'admin');
            assert(input.args&&typeof input.args==='object'&&!Array.isArray(input.args),'INVALID_ARGUMENT','Arguments must be an object');
            const args=input.args as Record<string,unknown>;if(action==='prompt'){assert(typeof args.text==='string'&&args.text.length<=200000,'INVALID_ARGUMENT','Message is too long or missing.');assert(args.behavior===undefined||args.behavior==='steer'||args.behavior==='followUp','INVALID_ARGUMENT','Choose steer or followUp while a task is running.');if(args.images){assert(Array.isArray(args.images)&&args.images.length<=8,'INVALID_ARGUMENT','Up to eight images are allowed.');for(const image of args.images as Record<string,unknown>[]){assert(image.type==='image'&&typeof image.data==='string'&&image.data.length<=12*1024*1024&&['image/png','image/jpeg','image/webp','image/gif'].includes(String(image.mimeType)),'INVALID_ARGUMENT','Invalid image attachment.');}}}
            const key=device.id+':'+parts[1]+':'+requestId;const signature=JSON.stringify({action,args});const existing=journals.get(key);
            if(existing){assert(existing.signature===signature,'REQUEST_ID_CONFLICT','This request ID was used for a different operation.',409);json(res,200,await existing.promise);return;}
            if(journals.size>1000)journals.delete(journals.keys().next().value!);
            const promise=runtime.call(action,args).then(data=>({requestId,status:'accepted' as const,data}));journals.set(key,{signature,promise});json(res,202,await promise);return;
          }
        }
        if(parts[0]==='devices'){
          auth.require(device,'admin');
          if(parts[1]==='pairing'&&method==='POST'){const input=await body(req);assert(Array.isArray(input.scopes),'INVALID_SCOPE','Select device permissions.');json(res,200,auth.issue(input.scopes as Scope[],String(input.name??'')));return;}
          if(method==='DELETE'){auth.revoke(parts[1]);for(const[s,id]of wsDevices)if(id===parts[1])s.close(4001,'Device revoked');json(res,200,{});return;}
          json(res,200,auth.list());return;
        }
        if(parts[0]==='events'&&parts[1]==='ticket'&&method==='POST'){json(res,200,{ticket:auth.ticket(device)});return;}
        if(parts[0]==='files'&&parts[1]==='resolve'&&method==='POST'){const input=await body(req);assert(Array.isArray(input.paths),'INVALID_ARGUMENT','Paths must be an array.');json(res,200,await catalog.resolveFiles(string(input.workspaceId,'workspace'),input.paths as string[]));return;}
        if(parts[0]==='files'&&method==='GET'){json(res,200,await catalog.files(url.searchParams.get('workspaceId')??'',url.searchParams.get('path')??''));return;}
        if(parts[0]==='file'&&method==='GET'){json(res,200,await catalog.readFile(url.searchParams.get('workspaceId')??'',url.searchParams.get('path')??''));return;}
        if(parts[0]==='diff'&&method==='GET'){json(res,200,await catalog.diff(url.searchParams.get('workspaceId')??'',url.searchParams.get('path')||undefined));return;}
        if(parts[0]==='download'&&(method==='GET'||method==='HEAD')){
          const{full}=await catalog.filePath(url.searchParams.get('workspaceId')??'',url.searchParams.get('path')??'');
          assert(!inside(stateDir,full),'PRIVATE_PATH','Application private state is not a downloadable artifact.',403);
          const inline=url.searchParams.get('inline')==='1';const ext=extname(full).toLowerCase();
          const inlineMimes:Record<string,string>={
            '.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.svg':'image/svg+xml','.bmp':'image/bmp','.ico':'image/x-icon','.avif':'image/avif',
            '.mp3':'audio/mpeg','.wav':'audio/wav','.ogg':'audio/ogg','.oga':'audio/ogg','.m4a':'audio/mp4','.aac':'audio/aac','.flac':'audio/flac','.opus':'audio/opus','.weba':'audio/webm',
            '.mp4':'video/mp4','.m4v':'video/mp4','.webm':'video/webm','.mov':'video/quicktime','.ogv':'video/ogg','.mkv':'video/x-matroska',
            '.pdf':'application/pdf',
          };
          const mime=inline&&inlineMimes[ext]?inlineMimes[ext]:'application/octet-stream';
          const isPdf=inline&&ext==='.pdf';
          if(isPdf)res.setHeader('x-frame-options','SAMEORIGIN');
          const total=statSync(full).size;const rangeHeader=req.headers.range;
          const headers:Record<string,string|number>={
            'content-type':mime,
            'content-disposition':inline&&inlineMimes[ext]?'inline':"attachment; filename*=UTF-8''"+encodeURIComponent(basename(full)),
            'x-content-type-options':'nosniff',
            'accept-ranges':'bytes',
            'content-security-policy':isPdf?"default-src 'self'; object-src 'self'; frame-ancestors 'self'":"sandbox; default-src 'none'",
            'cache-control':'no-store',
          };
          if(typeof rangeHeader==='string'&&rangeHeader.startsWith('bytes=')&&total>0){
            const[rawStart,rawEnd]=rangeHeader.slice(6).split(',')[0].split('-');
            let start=rawStart===''?Math.max(0,total-Number(rawEnd)):Number(rawStart);
            let end=rawStart===''?total-1:(rawEnd===''?total-1:Number(rawEnd));
            if(Number.isNaN(start)||Number.isNaN(end)||start<0||end>=total||start>end){res.writeHead(416,{'content-range':'bytes */'+total});res.end();return;}
            headers['content-range']='bytes '+start+'-'+end+'/'+total;headers['content-length']=end-start+1;
            res.writeHead(206,headers);if(method==='HEAD')res.end();else createReadStream(full,{start,end}).on('error',()=>res.destroy()).pipe(res);return;
          }
          headers['content-length']=total;res.writeHead(200,headers);if(method==='HEAD')res.end();else createReadStream(full).on('error',()=>res.destroy()).pipe(res);return;
        }
        throw new ApiError('NOT_FOUND','API route not found.',404);
      }
      assert(method==='GET'||method==='HEAD','METHOD_NOT_ALLOWED','Method not allowed.',405);
      const requested=resolve(publicDir,'.'+decodeURIComponent(path));assert(inside(publicDir,requested),'INVALID_PATH','Invalid asset path.');
      let file=existsSync(requested)&&extname(requested)?requested:join(publicDir,'index.html');
      assert(existsSync(file),'UI_NOT_BUILT','Build the WebUI before starting the installed application.',503);
      const mime:Record<string,string>={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.json':'application/json','.webmanifest':'application/manifest+json','.png':'image/png','.woff2':'font/woff2'};
      res.writeHead(200,{'content-type':mime[extname(file)]??'application/octet-stream','cache-control':file.endsWith('index.html')||file.endsWith('sw.js')?'no-cache':'public, max-age=3600','content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; font-src 'self'; object-src 'none'; frame-ancestors 'none'"});
      if(method==='HEAD')res.end();else createReadStream(file).on('error',()=>res.destroy()).pipe(res);
    }catch(error){const e=error instanceof ApiError?error:new ApiError('INTERNAL_ERROR',errorMessage(error),500);if(!res.headersSent)json(res,e.status,{error:{code:e.code,message:e.message,details:e.details}});else res.destroy();}
  }
  const server=options.tls?createHttpsServer({cert:readFileSync(options.tls.cert),key:readFileSync(options.tls.key)},(req,res)=>{void handler(req,res);}):createHttpServer((req,res)=>{void handler(req,res);});
  server.on('upgrade',(req,socket,head)=>{
    try{assert(originAllowed(req),'ORIGIN_DENIED','Origin denied',403);const url=new URL(req.url??'/','http://localhost');assert(url.pathname==='/api/v1/events','NOT_FOUND','Not found',404);const device=auth.consume(url.searchParams.get('ticket')??'');const runtime=runtimes.get(url.searchParams.get('runtimeId')??'');auth.require(device,'read');
      ws.handleUpgrade(req,socket,head,client=>{
        wsDevices.set(client,device.id);
        const deliver=(event:HostEvent)=>{if(!auth.exists(device.id)){client.close(4001,'Device revoked');return;}if(client.bufferedAmount>4*1024*1024){client.close(1013,'Resync required');return;}if(client.readyState===WebSocket.OPEN)client.send(JSON.stringify(event));};
        runtime.on('event',deliver);deliver(runtime.initial());
        client.on('close',()=>{runtime.off('event',deliver);wsDevices.delete(client);});
      });
    }catch{socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');socket.destroy();}
  });
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(options.port??4317,host,()=>{server.off('error',reject);resolve();});});
  const address=server.address();assert(address&&typeof address==='object','LISTEN_FAILED','Could not determine listening address.',500);
  const url=(options.tls?'https:':'http:')+'//'+(host.includes(':')?'['+host+']':host)+':'+address.port;
  return{url,port:address.port,auth,catalog,resources,runtimes,server,async close(){await runtimes.close();for(const client of ws.clients)client.terminate();ws.close();server.closeIdleConnections();await new Promise<void>(resolve=>{server.close(()=>resolve());setTimeout(()=>{server.closeAllConnections();resolve();},2000).unref();});}};
}
