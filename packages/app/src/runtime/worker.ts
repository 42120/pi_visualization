import {randomUUID} from 'node:crypto';
import {existsSync,statSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {createAgentSessionServices,createAgentSessionFromServices,createAgentSessionRuntime,SessionManager,SettingsManager,ProjectTrustStore,createCodemodeExtension,createToolSearchExtension,createMcpExtension,initTheme,Theme} from '@earendil-works/pi-coding-agent';
import type {AgentSession,AgentSessionRuntime,ExtensionUIContext,ExtensionUIDialogOptions,CreateAgentSessionRuntimeFactory} from '@earendil-works/pi-coding-agent';
import type {RuntimeSnapshot,Interaction,PluginPanel,TranscriptMessage,AuthProvider} from '@pi-webui/sdk/protocol';
import {treeEntries,transcript} from '../catalog/index.js';
import {errorMessage} from '../server/errors.js';
import {extraUserSkills} from '../resources/index.js';

let runtime:AgentSessionRuntime|undefined;
let runtimeId='';let closed=false;let initializing=true;let poll:ReturnType<typeof setInterval>|undefined;let refresh:ReturnType<typeof setTimeout>|undefined;
let statuses:Record<string,string>={};let widgets:Record<string,string[]>={};let diagnostics:string[]=[];let error:string|undefined;
let partialMessage:TranscriptMessage|undefined;
const interactions=new Map<string,{interaction:Interaction;resolve:(value:unknown)=>void;timer?:ReturnType<typeof setTimeout>}>();
const THINKING_LEVELS=['off','minimal','low','medium','high','xhigh','max'] as const;
type ThinkingLevel=typeof THINKING_LEVELS[number];
// The WebUI treats thinking as available for every model. Pi marks models
// without an explicit reasoning capability as non-reasoning and clamps every
// level to "off"; here only an explicit thinkingLevelMap restricts the list.
function thinkingLevels(session:AgentSession):string[]{
  if(session.supportsThinking())return session.getAvailableThinkingLevels();
  const map=session.model?.thinkingLevelMap;
  return THINKING_LEVELS.filter(level=>(level==='xhigh'||level==='max')?map?.[level]!==undefined:map?.[level]!==null);
}
function setThinkingLevel(session:AgentSession,level:ThinkingLevel,persist:boolean){
  if(session.supportsThinking()){session.setThinkingLevel(level,{persist});return;}
  const model=session.model;
  if(!model)throw new Error('Select a model before changing its thinking level.');
  // Let the native session record and persist the selection, then restore the
  // registered model metadata used for provider requests.
  session.agent.state.model={...model,reasoning:true};
  try{session.setThinkingLevel(level,{persist});}
  finally{session.agent.state.model=model;}
}
const send=(message:unknown)=>{if(process.connected)process.send?.(message);};
const emit=(type:string,data:unknown)=>send({event:type,data});
let expectedFile:{path:string;size:number;mtime:number}|undefined;
function checkpoint(){const path=runtime?.session.sessionFile;if(path&&existsSync(path)){const s=statSync(path);expectedFile={path,size:s.size,mtime:s.mtimeMs};}else expectedFile=undefined;}
function unchanged(){
  if(!expectedFile)return;
  const s=statSync(expectedFile.path);
  if(s.size===expectedFile.size&&s.mtimeMs===expectedFile.mtime)return;
  // Native extension commands may append after a public event but before our
  // debounced snapshot. Accept those writes only when disk still equals the
  // SessionManager's own in-memory entries; an external append has a new entry.
  const disk=readFileSync(expectedFile.path,'utf8').split('\n').filter(line=>line.trim()).map(line=>JSON.parse(line));
  const manager=runtime!.session.sessionManager;
  if(JSON.stringify(disk)!==JSON.stringify([manager.getHeader(),...manager.getEntries()]))throw new Error('SESSION_EXTERNALLY_MODIFIED: History changed in another program. Release and reopen this session.');
  checkpoint();
}
function panels():PluginPanel[]{
  const state=(globalThis as Record<string,unknown>).__pi_agent_state as {taskPanels?:Map<string,{jobId:string;taskId:string;name:string;status:string;progress:number;currentStep?:string;summary?:string;stageReports?:{conclusion:string;detail?:string}[];notes?:{text:string}[];outputSnapshot?:string}>}|undefined;
  return [...(state?.taskPanels?.values()??[])].map(p=>({id:p.jobId+':'+p.taskId,title:p.name,status:p.status,progress:p.progress,currentStep:p.currentStep,conclusion:p.stageReports?.at(-1)?.conclusion??p.summary,detail:[...(p.stageReports??[]).map(r=>r.conclusion+(r.detail?'\n'+r.detail:'')),p.outputSnapshot].filter(Boolean).join('\n\n'),notes:p.notes?.map(n=>n.text)}));
}
function snapshot():Partial<RuntimeSnapshot>{
  if(!runtime)return{id:runtimeId,status:error?'error':'starting',error,interactions:[...interactions.values()].map(i=>i.interaction)};
  const session=runtime.session;const services=runtime.services;const available=new Set(services.modelRuntime.getAvailableSnapshot().map(m=>m.provider+'/'+m.id));
  const loaded=services.resourceLoader.getExtensions();
  const loader=services.resourceLoader;
  const resources={skills:loader.getSkills().skills.map(s=>({name:s.name,path:s.filePath})),instructions:[...new Set([...loader.getAgentsFiles().agentsFiles.map(f=>f.path),...loader.getAppendSystemPromptSources().map(f=>f.path),...[loader.getSystemPromptSource()?.path].filter((p):p is string=>Boolean(p))])]};
  const queue={steering:[...session.getSteeringMessages()],followUp:[...session.getFollowUpMessages()]};
  const branch=session.sessionManager.getBranch();
  const messages=transcript(branch);
  if(partialMessage&&!messages.some(m=>m.role===partialMessage!.role&&m.timestamp===partialMessage!.timestamp&&m.toolCallId===partialMessage!.toolCallId))messages.push(partialMessage);
  return{id:runtimeId,sessionId:session.sessionId,cwd:session.sessionManager.getCwd(),name:session.sessionManager.getSessionName(),status:error?'error':initializing?'starting':session.isStreaming?'running':'idle',streaming:session.isStreaming,model:session.model?session.model.provider+'/'+session.model.id:'',thinking:session.thinkingLevel,thinkingLevels:thinkingLevels(session),messages,models:services.modelRuntime.getModels().map(m=>({id:m.id,provider:m.provider,name:m.name,qualifiedId:m.provider+'/'+m.id,contextWindow:m.contextWindow,reasoning:m.reasoning,available:available.has(m.provider+'/'+m.id)})),tools:session.getAllTools().map(t=>({name:t.name,description:t.description??''})),commands:session.extensionRunner.getRegisteredCommands().map(c=>({name:c.invocationName,description:c.description??''})),extensions:loaded.extensions.map(e=>({path:e.path,tools:[...e.tools.keys()],commands:[...e.commands.keys()]})),resources,queue,diagnostics:[...new Set([...diagnostics,...services.diagnostics.map(d=>d.message),...loaded.errors.map(e=>e.path+': '+e.error),...loader.getSkills().diagnostics.map(d=>d.message)])],statuses,widgets,panels:panels(),interactions:[...interactions.values()].map(i=>i.interaction),usage:session.getSessionStats(),autoCompact:session.autoCompactionEnabled,tree:treeEntries(session.sessionManager.getEntries()),leafId:session.sessionManager.getLeafId(),error,sessionRef:session.sessionFile};
}
function publish(){if(closed)return;checkpoint();emit('snapshot',snapshot());}
function schedule(){clearTimeout(refresh);refresh=setTimeout(publish,120);}
function ask(kind:Interaction['kind'],title:string,extra:Partial<Interaction>={},options?:ExtensionUIDialogOptions):Promise<unknown>{
  const id=randomUUID();const interaction:Interaction={id,runtimeId,kind,title,createdAt:Date.now(),...extra,...(options?.timeout?{expiresAt:Date.now()+options.timeout}:{})};
  return new Promise(resolve=>{const entry:{interaction:Interaction;resolve:(v:unknown)=>void;timer?:ReturnType<typeof setTimeout>}={interaction,resolve};
    const finish=(value:unknown)=>{if(!interactions.has(id))return;clearTimeout(entry.timer);interactions.delete(id);options?.signal?.removeEventListener('abort',abort);resolve(value);emit('interaction_resolved',{id});schedule();};
    const abort=()=>finish(undefined);entry.resolve=finish;interactions.set(id,entry);if(options?.timeout)entry.timer=setTimeout(abort,options.timeout);options?.signal?.addEventListener('abort',abort,{once:true});
    if(options?.signal?.aborted)abort();else{emit('interaction',interaction);schedule();}
  });
}
function unsupported(name:string){const message='Terminal component '+name+' uses a presentation fallback in this UI.';if(!diagnostics.includes(message))diagnostics.push(message);}
function uiContext():ExtensionUIContext{
  const plain=(text:string)=>text;
  const theme={fg:(_tone:string,text:string)=>text,bg:(_tone:string,text:string)=>text,bold:plain,italic:plain,underline:plain,strikethrough:plain,inverse:plain,getFgAnsi:()=>'',getBgAnsi:()=>'',name:'web'};
  return {
    select:async(title,options,opts)=>(await ask('select',title,{options},opts)) as string|undefined,
    confirm:async(title,message,opts)=>Boolean(await ask('confirm',title,{message},opts)),
    input:async(title,placeholder,opts)=>(await ask('input',title,{placeholder},opts)) as string|undefined,
    editor:async(title,prefill)=>(await ask('editor',title,{prefill})) as string|undefined,
    notify:(message,type)=>emit('status',{notification:{message,type}}),
    setStatus:(key,text)=>{if(text===undefined)delete statuses[key];else statuses[key]=text;schedule();},
    setWidget:(key,content)=>{if(Array.isArray(content))widgets[key]=content;else if(content===undefined)delete widgets[key];else unsupported('widget:'+key);schedule();},
    setWorkingMessage:(message)=>{if(message)statuses.working=message;else delete statuses.working;schedule();},
    setWorkingVisible:()=>{},setWorkingIndicator:()=>{},setHiddenThinkingLabel:()=>{},
    setFooter:()=>{unsupported('footer');},setHeader:()=>{},setTitle:()=>{},
    custom:async()=>{unsupported('custom');schedule();return undefined as never;},
    onTerminalInput:()=>()=>{},pasteToEditor:text=>emit('status',{editorText:text}),setEditorText:text=>emit('status',{editorText:text}),getEditorText:()=>'',setEditorComponent:()=>{unsupported('editor');},getEditorComponent:()=>undefined,addAutocompleteProvider:()=>{},getToolsExpanded:()=>false,setToolsExpanded:()=>{},getAllThemes:()=>[],getTheme:()=>undefined,setTheme:()=>({success:false,error:'Use the WebUI appearance setting.'}),theme:theme as unknown as Theme,
  };
}
let unsubscribe:(()=>void)|undefined;
async function bind(session:AgentSession){
  unsubscribe?.();statuses={};widgets={};
  partialMessage=undefined;
  unsubscribe=session.subscribe(event=>{if(event.type==='message_start'||event.type==='message_update')partialMessage=event.message as unknown as TranscriptMessage;if(event.type==='message_end'||event.type==='agent_settled')partialMessage=undefined;if(event.type==='message_end'&&event.message.role==='assistant'&&event.message.stopReason==='error'){error=event.message.errorMessage??'Model request failed';emit('error',{message:error});}emit('pi',event);if(event.type!=='message_update')schedule();if(event.type==='agent_settled')publish();});
  await session.bindExtensions({mode:'rpc',uiContext:uiContext(),onError:e=>{diagnostics.push(e.error);schedule();},commandContextActions:{waitForIdle:()=>session.waitForIdle(),newSession:async options=>runtime!.newSession(options),switchSession:async(path,options)=>runtime!.switchSession(path,options),fork:async(id,options)=>runtime!.fork(id,options),navigateTree:async(id,options)=>session.navigateTree(id,options),reload:async()=>session.reload()},shutdownHandler:()=>{emit('status',{notification:{message:'Extension requested runtime shutdown.',type:'warning'}});}});
}
async function initialize(input:{id:string;cwd:string;agentDir:string;sessionDir:string;sessionFile?:string;trust?:boolean;extensions:string[];userResourceDirs:string[];model?:string;thinking?:string}){
  runtimeId=input.id;initTheme('dark',false);
  const trustStore=new ProjectTrustStore(input.agentDir);
  const factory:CreateAgentSessionRuntimeFactory=async({cwd,sessionManager,sessionStartEvent})=>{
    process.chdir(cwd);
    const start=SettingsManager.create(cwd,input.agentDir,{projectTrusted:false});
    const trusted=input.trust??trustStore.get(cwd)??(start.getDefaultProjectTrust()==='always');
    const settings=SettingsManager.create(cwd,input.agentDir,{projectTrusted:trusted});
    const services=await createAgentSessionServices({cwd,agentDir:input.agentDir,settingsManager:settings,modelRuntimeSignal:AbortSignal.timeout(30000),resourceLoaderOptions:{additionalExtensionPaths:input.extensions,skillsOverride:base=>extraUserSkills(base,input.userResourceDirs??[],settings),extensionFactories:[{name:'codemode',builtin:true,replaceable:true,factory:createCodemodeExtension()},{name:'tool_search',builtin:true,replaceable:true,factory:createToolSearchExtension()},{name:'mcp',builtin:true,replaceable:true,factory:createMcpExtension()}]}});
    const created=await createAgentSessionFromServices({services,sessionManager,sessionStartEvent});
    return{...created,services,diagnostics:services.diagnostics};
  };
  const manager=input.sessionFile?SessionManager.open(input.sessionFile,input.sessionDir):SessionManager.create(input.cwd,input.sessionDir);
  runtime=await createAgentSessionRuntime(factory,{cwd:manager.getCwd(),agentDir:input.agentDir,sessionManager:manager});
  runtime.setRebindSession(bind);await bind(runtime.session);checkpoint();
  if(input.model)await command('model',{model:input.model});
  if(input.thinking)await command('thinking',{thinking:input.thinking});
  initializing=false;publish();
  let last='';poll=setInterval(()=>{const next=JSON.stringify(panels());if(next!==last){last=next;emit('plugins',panels());}},1000);poll.unref();
}
function startPrompt(session:AgentSession,text:string,images:unknown,behavior?:'steer'|'followUp'){
  error=undefined;const run=session.prompt(text,{images:images as never,streamingBehavior:behavior});
  void run.catch(e=>{error=errorMessage(e);emit('error',{message:error});publish();});schedule();
}
function userMessageInput(content:unknown){
  if(typeof content==='string')return{text:content,images:[]};
  const blocks=Array.isArray(content)?content as {type?:string;text?:string;data?:string;mimeType?:string}[]:[];
  return{
    text:blocks.filter(b=>b.type==='text').map(b=>b.text??'').join('\n'),
    images:blocks.filter(b=>b.type==='image'&&b.data&&b.mimeType).map(b=>({type:'image',data:b.data,mimeType:b.mimeType})),
  };
}
async function command(action:string,args:Record<string,unknown>){
  if(!runtime)throw new Error('Runtime is still starting.');const session=runtime.session;const models=runtime.services.modelRuntime;
  if(!['snapshot','auth','respond','abort'].includes(action))unchanged();
  if(action==='snapshot')return snapshot();
  if(action==='auth')return models.getProviders().map(p=>({id:p.id,name:p.name??p.id,...models.getProviderAuthStatus(p.id),oauth:Boolean(p.auth.oauth),apiKey:Boolean(p.auth.apiKey)})) as unknown as AuthProvider[];
  if(action==='respond'){const entry=interactions.get(String(args.id));if(!entry)throw new Error('INTERACTION_EXPIRED: This request has already ended.');if(entry.interaction.expiresAt&&entry.interaction.expiresAt<Date.now())throw new Error('INTERACTION_EXPIRED: Approval expired.');if(entry.interaction.kind==='select'&&args.value!==undefined&&!entry.interaction.options?.includes(String(args.value)))throw new Error('Invalid selection.');entry.resolve(args.value);return{};}
  if(action==='abort'){for(const entry of interactions.values())entry.resolve(undefined);await session.abort();publish();return{};}
  if(action==='prompt'){
    const text=String(args.text??'');if(!text.trim()&&!Array.isArray(args.images))throw new Error('Enter a message.');
    startPrompt(session,text,args.images,args.behavior as 'steer'|'followUp'|undefined);return{accepted:true};
  }
  if(session.isStreaming)throw new Error('RUNTIME_BUSY: Stop the current task before changing its runtime.');
  let editorText:string|undefined;
  if(action==='model'){const value=String(args.model);const split=value.indexOf('/');const model=models.getModel(value.slice(0,split),value.slice(split+1));if(!model)throw new Error('Model not found.');const previous=session.thinkingLevel;const explicit=session.settingsManager.getModelThinkingLevel(model.provider,model.id);await session.setModel(model,{persist:args.persist===true});if(!session.supportsThinking()&&explicit===undefined&&previous!=='off'&&thinkingLevels(session).includes(previous))setThinkingLevel(session,previous as ThinkingLevel,false);}
  else if(action==='thinking'){const level=String(args.thinking);if(!THINKING_LEVELS.includes(level as ThinkingLevel))throw new Error('Unsupported thinking level.');setThinkingLevel(session,level as ThinkingLevel,args.persist===true);}
  else if(action==='name')session.setSessionName(String(args.name).trim());
  else if(action==='compact'){void session.compact(String(args.instructions??'')).then(publish).catch(e=>{error=errorMessage(e);emit('error',{message:error});publish();});}
  else if(action==='tree'){const result=await session.navigateTree(String(args.entryId),{summarize:args.summarize===true});if(result.cancelled)return{cancelled:true};editorText=result.editorText;}
  else if(action==='fork')await runtime.fork(String(args.entryId),{position:args.position==='at'?'at':'before'});
  else if(action==='regenerate'||action==='edit'){
    const entryId=String(args.entryId??'');const entry=session.sessionManager.getEntry(entryId);
    if(!entry||entry.type!=='message'||entry.message.role!=='user')throw new Error('Only user messages can be edited or regenerated.');
    const original=userMessageInput(entry.message.content);
    const text=action==='edit'?String(args.text??'').trim():original.text;
    if(!text.trim()&&original.images.length===0)throw new Error('Message cannot be empty.');
    const navigated=await session.navigateTree(entryId);
    if(navigated.cancelled)return{cancelled:true};
    startPrompt(session,text,original.images.length?original.images:undefined);
  }
  else if(action==='reload'){await session.reload();await bind(runtime.session);}
  else if(action==='apiKey')await models.login(String(args.provider),'api_key',{prompt:async()=>String(args.key),notify:()=>{}});
  else if(action==='logout')await models.logout(String(args.provider));
  else if(action==='login'){
    void models.login(String(args.provider),'oauth',{prompt:async p=>{const labels=p.type==='select'?p.options.map(o=>o.label):undefined;const value=await ask(p.type==='select'?'select':'input',p.message,{options:labels,prefill:'placeholder' in p?String(p.placeholder??''):''},{signal:p.signal});if(value===undefined)throw new Error('Authentication cancelled');return p.type==='select'?p.options.find(o=>o.label===value)?.id??String(value):String(value);},notify:event=>{const e=event as unknown as Record<string,unknown>;if(typeof e.url==='string')emit('status',{oauthUrl:e.url});else if(typeof e.verificationUri==='string')emit('status',{oauthUrl:e.verificationUri,notification:{message:'Authorization code: '+String(e.userCode),type:'info'}});else emit('status',{notification:{message:String(e.message??'Authentication in progress'),type:'info'}});}}).then(publish).catch(e=>{emit('error',{message:errorMessage(e)});schedule();});
  } else throw new Error('Unknown runtime operation: '+action);
  publish();return editorText!==undefined?{editorText}:{};
}
process.on('message',async(message:{requestId:string;action:string;args:Record<string,unknown>})=>{
  try{const result=message.action==='init'?await initialize(message.args as unknown as Parameters<typeof initialize>[0]):message.action==='shutdown'?await shutdown():await command(message.action,message.args);send({requestId:message.requestId,result});}catch(e){const messageText=errorMessage(e);send({requestId:message.requestId,error:messageText});if(!runtime||message.action==='init'){initializing=false;error=messageText;publish();}}
});
async function shutdown(){closed=true;clearInterval(poll);clearTimeout(refresh);for(const entry of [...interactions.values()])entry.resolve(undefined);await runtime?.session.abort();await runtime?.dispose();unsubscribe?.();setTimeout(()=>process.disconnect?.(),10).unref();}
process.on('disconnect',()=>{void shutdown();});
