import {fork,type ChildProcess} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import {ApiError,assert,errorMessage} from '../server/errors.js';
import type {RuntimeSnapshot,RuntimeSummary,HostEvent,OpenSessionInput} from '@pi-webui/sdk/protocol';
import {Catalog} from '../catalog/index.js';

function workerArgs(){
  const result:string[]=[];
  for(let i=0;i<process.execArgv.length;i++){
    const arg=process.execArgv[i];
    if(arg==='--import'&&process.execArgv[i+1]==='tsx'){result.push('--import',import.meta.resolve('tsx'));i++;continue;}
    if(arg==='--import=tsx'){result.push('--import='+import.meta.resolve('tsx'));continue;}
    if(['--input-type','--eval','-e','--print','-p'].includes(arg)){i++;continue;}
    if(/^--(input-type|eval|print|inspect|inspect-brk)(=|$)/.test(arg))continue;
    result.push(arg);
  }
  return result;
}

export class Runtime extends EventEmitter {
  readonly id=randomUUID();readonly streamId=randomUUID();seq=0;
  snapshot:RuntimeSnapshot;
  child:ChildProcess;private pending=new Map<string,{resolve:(v:unknown)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}>();private ended=false;
  constructor(readonly catalog:Catalog,cwd:string,sessionFile:string|undefined,sessionDir:string,trust:boolean|undefined,extensions:string[],userResourceDirs:string[],selection:Pick<OpenSessionInput,'model'|'thinking'>={}){
    super();this.setMaxListeners(100);
    this.snapshot={id:this.id,sessionId:'',cwd,streaming:false,status:'starting',messages:[],model:'',thinking:'medium',thinkingLevels:[],models:[],tools:[],activeTools:[],commands:[],extensions:[],diagnostics:[],statuses:{},widgets:{},panels:[],interactions:[],usage:{},autoCompact:false,autoRetry:false,isCompacting:false,isRetrying:false,bashRunning:false,tree:[],leafId:null,streamId:this.streamId,seq:0,sessionRef:sessionFile?catalog.reference(sessionFile):undefined};
    this.child=fork(new URL(import.meta.url.endsWith('.ts')?'./worker.ts':'./worker.js',import.meta.url),[],{cwd,env:{...process.env,PI_CODING_AGENT_DIR:catalog.agentDir},execArgv:workerArgs(),stdio:['ignore','ignore','pipe','ipc'],serialization:'advanced'});
    this.child.on('error',e=>{this.snapshot.status='error';this.snapshot.error=errorMessage(e);this.publish('snapshot',this.snapshot);});
    this.child.stderr?.on('data',()=>{}); // Plugin console output must never corrupt IPC or expose credentials to browser logs.
    this.child.on('message',(message:{requestId?:string;result?:unknown;error?:string;event?:HostEvent['type'];data?:unknown})=>{
      if(message.requestId){const entry=this.pending.get(message.requestId);if(!entry)return;clearTimeout(entry.timer);this.pending.delete(message.requestId);message.error?entry.reject(new ApiError(message.error.split(':')[0].includes('_')?message.error.split(':')[0]:'RUNTIME_ERROR',message.error)):entry.resolve(message.result);return;}
      if(message.event==='snapshot'){const patch=message.data as Partial<RuntimeSnapshot>;if(patch.sessionRef)patch.sessionRef=catalog.reference(patch.sessionRef);this.snapshot={...this.snapshot,...patch};this.publish('snapshot',this.snapshot);}
      else if(message.event==='state'){const patch=message.data as Partial<RuntimeSnapshot>;if(patch.sessionRef)patch.sessionRef=catalog.reference(patch.sessionRef);this.snapshot={...this.snapshot,...patch};this.publish('state',patch);}
      else if(message.event==='interaction'){const item=message.data as RuntimeSnapshot['interactions'][number];this.snapshot.interactions=[...this.snapshot.interactions.filter(i=>i.id!==item.id),item];this.publish('interaction',item);}
      else if(message.event==='interaction_resolved'){const{id}=message.data as{id:string};this.snapshot.interactions=this.snapshot.interactions.filter(i=>i.id!==id);this.publish('interaction_resolved',{id});}
      else if(message.event==='plugins'){this.snapshot.panels=message.data as RuntimeSnapshot['panels'];this.publish('plugins',message.data);}
      else if(message.event){
        if(message.event==='pi'){
          const event=message.data as {type:string;message?:RuntimeSnapshot['messages'][number]};
          if(event.type==='agent_start'){this.snapshot.streaming=true;this.snapshot.status='running';}
          if(event.type==='agent_settled'){this.snapshot.streaming=false;this.snapshot.status='idle';}
          if(event.message&&['message_start','message_update','message_end'].includes(event.type)){
            const item=event.message;
            const index=this.snapshot.messages.findIndex(m=>m.role===item.role&&m.timestamp===item.timestamp&&m.toolCallId===item.toolCallId);
            if(index<0)this.snapshot.messages.push(item);else this.snapshot.messages[index]=item;
          }
        }
        this.publish(message.event,message.data);
      }
    });
    this.child.on('exit',(code)=>{this.ended=true;for(const entry of this.pending.values()){clearTimeout(entry.timer);entry.reject(new ApiError('RUNTIME_EXITED','Runtime stopped ('+code+').',500));}this.pending.clear();if(this.snapshot.status!=='error')this.snapshot.status='error';this.snapshot.streaming=false;this.publish('closed',{message:'Runtime stopped. History remains available.'});});
    void this.call('init',{id:this.id,cwd,sessionFile,sessionDir,agentDir:catalog.agentDir,trust,extensions,userResourceDirs,...selection},120000).catch(e=>{this.snapshot.status='error';this.snapshot.error=errorMessage(e);this.publish('snapshot',this.snapshot);});
  }
  publish(type:HostEvent['type'],data:unknown){const event:HostEvent={streamId:this.streamId,seq:++this.seq,runtimeId:this.id,type,data};this.snapshot.seq=this.seq;if(type==='snapshot')event.data={...this.snapshot};this.emit('event',event);return event;}
  initial():HostEvent{return{streamId:this.streamId,seq:this.seq,type:'snapshot',runtimeId:this.id,data:{...this.snapshot}};}
  call(action:string,args:Record<string,unknown>={},timeout=30000):Promise<unknown>{
    if(this.ended)return Promise.reject(new ApiError('RUNTIME_EXITED','Release and reopen this runtime.',409));
    const requestId=randomUUID();return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{this.pending.delete(requestId);reject(new ApiError('RUNTIME_TIMEOUT','Operation timed out; inspect its state before retrying.',504));},timeout);this.pending.set(requestId,{resolve,reject,timer});this.child.send({requestId,action,args},error=>{if(error){clearTimeout(timer);this.pending.delete(requestId);reject(error);}});});
  }
  async stop(){if(this.ended)return;try{await this.call('shutdown',{},6000);}catch{this.child.kill('SIGTERM');}if(!this.ended){const child=this.child;const timer=setTimeout(()=>child.kill('SIGKILL'),3000);timer.unref();}}
}
export class RuntimeManager {
  readonly runtimes=new Map<string,Runtime>();
  constructor(readonly catalog:Catalog,readonly extensions:string[]=[],readonly userResourceDirs:string[]=[]){}
  async open(input:OpenSessionInput){
    let workspace=input.workspaceId?this.catalog.getWorkspace(input.workspaceId):undefined;let file:string|undefined;
    if(input.sessionRef){const preview=await this.catalog.preview(input.sessionRef);file=this.catalog.getPath(input.sessionRef);workspace=await this.catalog.open(preview.session.cwd);const existing=[...this.runtimes.values()].find(r=>r.snapshot.sessionRef===input.sessionRef);if(existing)return existing.snapshot;}
    assert(workspace,'WORKSPACE_REQUIRED','Choose a workspace first.');
    assert(this.runtimes.size<8,'RUNTIME_LIMIT','Release an unused session before opening another.');
    const runtime=new Runtime(this.catalog,workspace.cwd,file,workspace.sessionDir,input.trust,this.extensions,this.userResourceDirs,{model:input.model,thinking:input.thinking});this.runtimes.set(runtime.id,runtime);return runtime.snapshot;
  }
  get(id:string){const runtime=this.runtimes.get(id);assert(runtime,'RUNTIME_NOT_FOUND','Runtime not found.',404);return runtime;}
  summaries():RuntimeSummary[]{return[...this.runtimes.values()].map(r=>({id:r.id,sessionId:r.snapshot.sessionId,cwd:r.snapshot.cwd,name:r.snapshot.name,streaming:r.snapshot.streaming,status:r.snapshot.status,sessionRef:r.snapshot.sessionRef}));}
  async release(id:string){const runtime=this.get(id);assert(!runtime.snapshot.streaming,'RUNTIME_BUSY','Stop this task before releasing its session.',409);await runtime.stop();this.runtimes.delete(id);}
  async close(){await Promise.allSettled([...this.runtimes.values()].map(r=>r.stop()));this.runtimes.clear();}
}
