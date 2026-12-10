import {randomUUID} from 'node:crypto';
import {existsSync,statSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAgentSessionServices,createAgentSessionFromServices,createAgentSessionRuntime,SessionManager,SettingsManager,ProjectTrustStore,createCodemodeExtension,createToolSearchExtension,createMcpExtension,initTheme,Theme} from '@earendil-works/pi-coding-agent';
import type {AgentSession,AgentSessionRuntime,ExtensionUIContext,ExtensionUIDialogOptions,CreateAgentSessionRuntimeFactory,CacheWarmingMode} from '@earendil-works/pi-coding-agent';
import type {RuntimeSnapshot,Interaction,PluginPanel,TranscriptMessage,AuthProvider,ModelInfo} from '@pi-webui/sdk/protocol';
import {treeEntries,transcript} from '../catalog/index.js';
import {errorMessage} from '../server/errors.js';
import {extraUserSkills} from '../resources/index.js';

let runtime:AgentSessionRuntime|undefined;
const workerStartedAt=Date.now();
let runtimeId='';let closed=false;let initializing=true;let poll:ReturnType<typeof setInterval>|undefined;let refresh:ReturnType<typeof setTimeout>|undefined;let pendingFull=false;
let statuses:Record<string,string>={};let widgets:Record<string,string[]>={};let diagnostics:string[]=[];let error:string|undefined;
type RenderComponent={render?:(width:number)=>string[];handleInput?:(data:string)=>void;dispose?:()=>void;invalidate?:()=>void};
const VIRTUAL_TUI_WIDTH=84;
const WEBUI_MEDIA_PROMPT=`[Pi WebUI File & Media Presentation]
When creating, generating, or referencing files for the user (images, audio, video, PDFs, reports, archives, or code files):
- Prefer saving output files inside the active workspace directory (or a subfolder within it).
- Reference them using standard relative Markdown links such as ![caption](path/to/image.png) or [label](path/to/file.ext).
- Pi WebUI automatically renders inline image previews, interactive audio/video players, document previews, and direct download actions for workspace files.`;
const stripAnsi=(text:string)=>text.replace(/\x1b\[[0-9;]*m/g,'');
const widgetComponents=new Map<string,RenderComponent>();
let customHeader:RenderComponent|undefined;let customFooter:RenderComponent|undefined;
let editorText='';let toolsExpanded=false;
const DEFAULT_KEYBINDINGS:Record<string,string[]>={
  'tui.select.up':['\x1b[A','k'],
  'tui.select.down':['\x1b[B','j'],
  'tui.select.pageUp':['\x1b[5~'],
  'tui.select.pageDown':['\x1b[6~'],
  'tui.select.confirm':['\r','\n'],
  'tui.select.cancel':['\x1b','\x03'],
  'tui.input.submit':['\r','\n'],
  'tui.input.cancel':['\x1b'],
  'tui.input.tab':['\t'],
  'tui.editor.cursorUp':['\x1b[A'],
  'tui.editor.cursorDown':['\x1b[B'],
  'tui.editor.cursorLeft':['\x1b[D'],
  'tui.editor.cursorRight':['\x1b[C'],
  'app.interrupt':['\x03'],
};
const tuiKeybindings={
  matches:(data:string,id:string)=>(DEFAULT_KEYBINDINGS[id]??[]).includes(data),
  getKeys:(id:string)=>DEFAULT_KEYBINDINGS[id]??[],
  getUserConfig:()=>({}),
};
function renderComponentText(component:RenderComponent|undefined,width=VIRTUAL_TUI_WIDTH):string[]{
  if(!component?.render)return[];
  try{const lines=component.render(width);return Array.isArray(lines)?lines.map(line=>stripAnsi(String(line))):[];}
  catch{return[];}
}
function syncWidget(key:string){const component=widgetComponents.get(key);if(component)widgets[key]=renderComponentText(component,VIRTUAL_TUI_WIDTH);}
function syncAllWidgets(){for(const key of widgetComponents.keys())syncWidget(key);}
function clearWidgets(){
  for(const component of widgetComponents.values()){try{component.dispose?.();}catch{}}
  widgetComponents.clear();widgets={};
  try{customHeader?.dispose?.();}catch{}customHeader=undefined;
  try{customFooter?.dispose?.();}catch{}customFooter=undefined;
}
let partialMessage:TranscriptMessage|undefined;let cachedModels:ModelInfo[]=[];
type InteractionEntry={interaction:Interaction;resolve:(value:unknown)=>void;timer?:ReturnType<typeof setTimeout>;onKey?:(key:string)=>void;hidden?:boolean};
const interactions=new Map<string,InteractionEntry>();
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
function refreshModels(){
  if(!runtime)return;
  const services=runtime.services;
  const available=new Set(services.modelRuntime.getAvailableSnapshot().map(m=>m.provider+'/'+m.id));
  cachedModels=services.modelRuntime.getModels().map(m=>({
    id:m.id,provider:m.provider,name:m.name,qualifiedId:m.provider+'/'+m.id,
    contextWindow:m.contextWindow,reasoning:m.reasoning,available:available.has(m.provider+'/'+m.id),
    thinkingLevels:THINKING_LEVELS.filter(level=>level!=='xhigh'&&level!=='max'||m.thinkingLevelMap?.[level as 'xhigh'|'max']!=null),
  }));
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
  const state=(globalThis as Record<string,unknown>).__pi_agent_state as {
    jobs?:Map<string,{ownerSessionId?:string;createdAt?:number}>;
    taskPanels?:Map<string,{jobId:string;taskId:string;name:string;status:string;progress:number;currentStep?:string;summary?:string;createdAt?:number;updatedAt?:number;ownerSessionId?:string;stageReports?:{conclusion:string;detail?:string}[];notes?:{text:string}[];outputSnapshot?:string}>;
  }|undefined;
  const currentSessionId=runtime?.session.sessionId;
  const out:PluginPanel[]=[];
  for(const p of state?.taskPanels?.values()??[]){
    const job=state?.jobs?.get(p.jobId);
    const ownerSessionId=job?.ownerSessionId??p.ownerSessionId;
    const createdAt=p.createdAt??job?.createdAt;
    const sameSession=Boolean(currentSessionId&&ownerSessionId===currentSessionId);
    const fromCurrentRuntime=Boolean(job&&(!ownerSessionId||!currentSessionId||ownerSessionId===currentSessionId))||(typeof createdAt==='number'&&createdAt>=workerStartedAt&&(!ownerSessionId||!currentSessionId||ownerSessionId===currentSessionId));
    if(!sameSession&&!fromCurrentRuntime)continue;
    out.push({
      id:p.jobId+':'+p.taskId,
      jobId:p.jobId,
      ownerSessionId,
      createdAt,
      updatedAt:p.updatedAt,
      belongsToCurrentSession:sameSession||Boolean(job&&(!ownerSessionId||!currentSessionId)),
      title:p.name,
      status:p.status,
      progress:p.progress,
      currentStep:p.currentStep,
      conclusion:p.stageReports?.at(-1)?.conclusion??p.summary,
      detail:[...(p.stageReports??[]).map(r=>r.conclusion+(r.detail?'\n'+r.detail:'')),p.outputSnapshot].filter(Boolean).join('\n\n'),
      notes:p.notes?.map(n=>n.text),
    });
  }
  return out.sort((a,b)=>(b.updatedAt??b.createdAt??0)-(a.updatedAt??a.createdAt??0));
}
function lightState():Partial<RuntimeSnapshot>{
  if(!runtime)return{id:runtimeId,status:error?'error':'starting',error};
  syncAllWidgets();
  const session=runtime.session;
  return{
    id:runtimeId,sessionId:session.sessionId,cwd:session.sessionManager.getCwd(),name:session.sessionManager.getSessionName(),
    status:error?'error':initializing?'starting':session.isStreaming?'running':'idle',
    streaming:session.isStreaming,bashRunning:session.isBashRunning,isCompacting:session.isCompacting,isRetrying:session.isRetrying,
    model:session.model?session.model.provider+'/'+session.model.id:'',thinking:session.thinkingLevel,thinkingLevels:thinkingLevels(session),
    activeTools:session.getActiveToolNames(),queue:{steering:[...session.getSteeringMessages()],followUp:[...session.getFollowUpMessages()]},
    statuses:{...statuses},widgets:{...widgets},usage:session.getSessionStats(),
    autoCompact:session.autoCompactionEnabled,autoRetry:session.autoRetryEnabled,
    steeringMode:session.steeringMode,followUpMode:session.followUpMode,
    cacheWarming:session.settingsManager.getCacheWarmingMode(),error,sessionRef:session.sessionFile,
  };
}
function snapshot():Partial<RuntimeSnapshot>{
  if(!runtime)return{id:runtimeId,status:error?'error':'starting',error,interactions:[...interactions.values()].filter(i=>!i.hidden).map(i=>i.interaction)};
  const session=runtime.session;const services=runtime.services;
  const loaded=services.resourceLoader.getExtensions();
  const loader=services.resourceLoader;
  const resources={skills:loader.getSkills().skills.map(s=>({name:s.name,path:s.filePath})),instructions:[...new Set([...loader.getAgentsFiles().agentsFiles.map(f=>f.path),...loader.getAppendSystemPromptSources().map(f=>f.path),...[loader.getSystemPromptSource()?.path].filter((p):p is string=>Boolean(p))])]};
  const branch=session.sessionManager.getBranch();
  const messages=transcript(branch);
  if(partialMessage&&!messages.some(m=>m.role===partialMessage!.role&&m.timestamp===partialMessage!.timestamp&&m.toolCallId===partialMessage!.toolCallId))messages.push(partialMessage);
  const commands=[
    ...session.extensionRunner.getRegisteredCommands().map(c=>({name:c.invocationName,description:c.description??'',source:'extension' as const})),
    ...session.promptTemplates.map(p=>({name:p.name,description:p.description??'',source:'prompt' as const})),
  ];
  return{
    ...lightState(),messages,models:cachedModels,
    tools:session.getAllTools().map(t=>({name:t.name,description:t.description??''})),
    commands,extensions:loaded.extensions.map(e=>({
      path:e.path,
      tools:[...e.tools.keys()],
      commands:[...e.commands.keys()],
      toolDetails:[...e.tools.values()].map(t=>({name:t.definition.name,label:t.definition.label,description:t.definition.description})),
      commandDetails:[...e.commands.entries()].map(([name,c])=>({name,description:c.description})),
      shortcuts:[...e.shortcuts.keys()],
      flags:[...e.flags.keys()],
    })),
    resources,diagnostics:[...new Set([...diagnostics,...services.diagnostics.map(d=>d.message),...(runtime.modelFallbackMessage?[runtime.modelFallbackMessage]:[]),...loaded.errors.map(e=>e.path+': '+e.error),...(loaded.warnings??[]).map(w=>w.warning),...loader.getSkills().diagnostics.map(d=>d.message)])],
    panels:panels(),interactions:[...interactions.values()].filter(i=>!i.hidden).map(i=>i.interaction),
    tree:treeEntries(session.sessionManager.getEntries()),leafId:session.sessionManager.getLeafId(),
  };
}
function publish(){if(closed)return;clearTimeout(refresh);pendingFull=false;checkpoint();emit('snapshot',snapshot());}
function publishState(){if(closed)return;checkpoint();emit('state',lightState());}
function schedule(full=false){
  if(full)pendingFull=true;
  clearTimeout(refresh);
  refresh=setTimeout(()=>{const needFull=pendingFull;pendingFull=false;if(needFull)publish();else publishState();},120);
}
function ask(kind:Interaction['kind'],title:string,extra:Partial<Interaction>={},options?:ExtensionUIDialogOptions,onOpen?:(id:string,entry:InteractionEntry)=>void):Promise<unknown>{
  const id=randomUUID();const interaction:Interaction={id,runtimeId,kind,title,createdAt:Date.now(),...(options?.blockedKind?{blockedKind:options.blockedKind}:{}),...extra,...(options?.timeout?{expiresAt:Date.now()+options.timeout}:{})};
  return new Promise(resolve=>{const entry:InteractionEntry={interaction,resolve};
    const finish=(value:unknown)=>{if(!interactions.has(id))return;clearTimeout(entry.timer);interactions.delete(id);options?.signal?.removeEventListener('abort',abort);resolve(value);emit('interaction_resolved',{id});schedule(false);};
    const abort=()=>finish(undefined);entry.resolve=finish;interactions.set(id,entry);onOpen?.(id,entry);if(options?.timeout)entry.timer=setTimeout(abort,options.timeout);options?.signal?.addEventListener('abort',abort,{once:true});
    if(options?.signal?.aborted)abort();else if(!entry.hidden){emit('interaction',interaction);schedule(false);}
  });
}
function unsupported(name:string){const message='Terminal component '+name+' uses a presentation fallback in this UI.';if(!diagnostics.includes(message))diagnostics.push(message);}
function uiContext():ExtensionUIContext{
  const plain=(text:string)=>text;
  const theme={fg:(_tone:string,text:string)=>text,bg:(_tone:string,text:string)=>text,bold:plain,italic:plain,underline:plain,strikethrough:plain,inverse:plain,getFgAnsi:()=>'',getBgAnsi:()=>'',name:'web'};
  const makeTui=(onRender:()=>void)=>({terminal:{columns:VIRTUAL_TUI_WIDTH,rows:30,getKittyProtocolActive:()=>false},requestRender:onRender});
  const footerDataProvider={getGitBranch:()=>undefined,getExtensionStatuses:()=>new Map(Object.entries(statuses)),onBranchChange:()=>()=>{}};
  return {
    select:async(title,options,opts)=>(await ask('select',title,{options},opts)) as string|undefined,
    confirm:async(title,message,opts)=>Boolean(await ask('confirm',title,{message},opts)),
    input:async(title,placeholder,opts)=>(await ask('input',title,{placeholder},opts)) as string|undefined,
    editor:async(title,prefill)=>(await ask('editor',title,{prefill})) as string|undefined,
    notify:(message,type)=>emit('status',{notification:{message,type}}),
    setStatus:(key,text)=>{if(text===undefined)delete statuses[key];else statuses[key]=text;schedule(false);},
    setWidget:(key,content)=>{
      const previous=widgetComponents.get(key);
      if(previous){try{previous.dispose?.();}catch{}widgetComponents.delete(key);}
      if(content===undefined){delete widgets[key];}
      else if(Array.isArray(content)){widgets[key]=content.map(line=>stripAnsi(String(line)));}
      else if(typeof content==='function'){
        let building=true;
        const widgetTui=makeTui(()=>{if(!building){syncWidget(key);schedule(false);}});
        try{
          const component=content(widgetTui as never,theme as never) as RenderComponent;
          if(component){widgetComponents.set(key,component);syncWidget(key);}
        }finally{building=false;}
      }else unsupported('widget:'+key);
      schedule(false);
    },
    setWorkingMessage:(message)=>{if(message)statuses.working=message;else delete statuses.working;schedule(false);},
    setWorkingVisible:()=>{},setWorkingIndicator:()=>{},setHiddenThinkingLabel:()=>{},
    setFooter:factory=>{try{customFooter?.dispose?.();}catch{}customFooter=factory?factory(makeTui(()=>{}) as never,theme as never,footerDataProvider as never) as RenderComponent:undefined;},
    setHeader:factory=>{try{customHeader?.dispose?.();}catch{}customHeader=factory?factory(makeTui(()=>{}) as never,theme as never) as RenderComponent:undefined;},
    setTitle:()=>{},
    custom:async(factory,options)=>{
      let settled=false;let hidden=false;let focused=true;let component:RenderComponent|undefined;let interactionId:string|undefined;let interactionEntry:InteractionEntry|undefined;
      let resolveCustom!:(value:unknown)=>void;const promise=new Promise<unknown>(resolve=>{resolveCustom=resolve;});
      const done=(result:unknown)=>{if(settled)return;settled=true;try{component?.dispose?.();}catch{}if(interactionId)interactions.get(interactionId)?.resolve(result);resolveCustom(result);};
      const syncCustomRender=()=>{
        if(!interactionEntry||!component||settled)return;
        const nextMessage=renderComponentText(component,VIRTUAL_TUI_WIDTH).join('\n')||'（空白视图）';
        if(nextMessage!==interactionEntry.interaction.message){
          interactionEntry.interaction={...interactionEntry.interaction,message:nextMessage};
          if(!hidden)emit('interaction',interactionEntry.interaction);
        }
      };
      const handle={
        hide:()=>done(undefined),
        setHidden:(next:boolean)=>{
          if(hidden===next||!interactionId||!interactionEntry||settled)return;
          hidden=next;interactionEntry.hidden=next;
          if(next)emit('interaction_resolved',{id:interactionId});
          else{syncCustomRender();emit('interaction',interactionEntry.interaction);}
        },
        isHidden:()=>hidden,
        focus:()=>{focused=true;},
        unfocus:()=>{focused=false;},
        isFocused:()=>focused,
      };
      const customTui=makeTui(()=>{if(!settled)syncCustomRender();});
      try{
        component=(await factory(customTui as never,theme as never,tuiKeybindings as never,done as never)) as RenderComponent;
        if(settled)return await promise as never;
        const rendered=renderComponentText(component,VIRTUAL_TUI_WIDTH).join('\n');
        const title=options?.blocked?.message||'交互视图';
        const answer=await ask('custom',title,{message:rendered||'（空白视图）',options:['关闭']},options?.blocked?{blockedKind:options.blocked.kind}:undefined,(id,entry)=>{
          interactionId=id;interactionEntry=entry;entry.hidden=hidden;
          entry.onKey=(key:string)=>{try{component?.handleInput?.(key);}catch{}if(!settled)syncCustomRender();};
          options?.onHandle?.(handle as never);
        });
        if(!settled){try{component?.handleInput?.('\x1b');}catch{}if(!settled)done(answer==='关闭'?undefined:answer);}
      }catch{if(!settled)done(undefined);}
      return await promise as never;
    },
    onTerminalInput:()=>()=>{},
    pasteToEditor:text=>{editorText+=text;emit('status',{editorText});},
    setEditorText:text=>{editorText=text;emit('status',{editorText});},
    getEditorText:()=>editorText,
    setEditorComponent:()=>{unsupported('editor');},getEditorComponent:()=>undefined,addAutocompleteProvider:()=>{},
    getToolsExpanded:()=>toolsExpanded,setToolsExpanded:expanded=>{toolsExpanded=expanded;},
    getAllThemes:()=>[],getTheme:()=>undefined,setTheme:()=>({success:false,error:'Use the WebUI appearance setting.'}),theme:theme as unknown as Theme,
  };
}
let unsubscribe:(()=>void)|undefined;
async function bind(session:AgentSession){
  unsubscribe?.();statuses={};clearWidgets();
  partialMessage=undefined;refreshModels();
  unsubscribe=session.subscribe(event=>{
    if(event.type==='message_start'||event.type==='message_update')partialMessage=event.message as unknown as TranscriptMessage;
    if(event.type==='message_end'||event.type==='agent_settled')partialMessage=undefined;
    if(event.type==='message_end'&&event.message.role==='assistant'&&event.message.stopReason==='error'){error=event.message.errorMessage??'Model request failed';emit('error',{message:error});}
    emit('pi',event);
    if(event.type==='agent_settled'){publish();return;}
    if(event.type==='message_update')return;
    schedule(event.type==='message_end'||event.type==='compaction_end'||event.type==='session_info_changed'||event.type==='entry_appended');
  });
  await session.bindExtensions({mode:'rpc',uiContext:uiContext(),onError:e=>{diagnostics.push(e.error);schedule(false);},commandContextActions:{waitForIdle:()=>session.waitForIdle(),newSession:async options=>runtime!.newSession(options),switchSession:async(path,options)=>runtime!.switchSession(path,options),fork:async(id,options)=>runtime!.fork(id,options),navigateTree:async(id,options)=>session.navigateTree(id,options),reload:async()=>session.reload({beforeSessionStart:()=>{statuses={};clearWidgets();}})},shutdownHandler:()=>{emit('status',{notification:{message:'Extension requested runtime shutdown.',type:'warning'}});}});
}
async function initialize(input:{id:string;cwd:string;agentDir:string;sessionDir:string;sessionFile?:string;trust?:boolean;extensions:string[];userResourceDirs:string[];model?:string;thinking?:string}){
  runtimeId=input.id;initTheme('dark',false);
  const trustStore=new ProjectTrustStore(input.agentDir);
  const factory:CreateAgentSessionRuntimeFactory=async({cwd,sessionManager,sessionStartEvent})=>{
    process.chdir(cwd);
    const start=SettingsManager.create(cwd,input.agentDir,{projectTrusted:false});
    const trusted=input.trust??trustStore.get(cwd)??(start.getDefaultProjectTrust()==='always');
    const settings=SettingsManager.create(cwd,input.agentDir,{projectTrusted:trusted});
    const services=await createAgentSessionServices({cwd,agentDir:input.agentDir,settingsManager:settings,modelRuntimeSignal:AbortSignal.timeout(30000),resourceLoaderOptions:{additionalExtensionPaths:input.extensions,skillsOverride:base=>extraUserSkills(base,input.userResourceDirs??[],settings),appendSystemPromptOverride:base=>[...base,WEBUI_MEDIA_PROMPT],extensionFactories:[{name:'codemode',builtin:true,replaceable:true,factory:createCodemodeExtension()},{name:'tool_search',builtin:true,replaceable:true,factory:createToolSearchExtension()},{name:'mcp',builtin:true,replaceable:true,factory:createMcpExtension()}]}});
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
  error=undefined;editorText='';const run=session.prompt(text,{images:images as never,streamingBehavior:behavior});
  void run.catch(e=>{error=errorMessage(e);emit('error',{message:error});publish();});schedule(false);
}
function startBash(session:AgentSession,cmd:string,excludeFromContext:boolean){
  error=undefined;
  void (async()=>{
    try{
      const eventResult=await session.extensionRunner.emitUserBash({type:'user_bash',command:cmd,excludeFromContext,cwd:session.sessionManager.getCwd()});
      if(eventResult?.result){session.recordBashResult(cmd,eventResult.result,{excludeFromContext});}
      else{await session.executeBash(cmd,delta=>{emit('pi',{type:'bash_execution_update',delta});},{excludeFromContext,operations:eventResult?.operations});}
    }catch(e){error=errorMessage(e);emit('error',{message:error});}
    finally{publish();}
  })();
  schedule(false);
}
function userMessageInput(content:unknown){
  if(typeof content==='string')return{text:content,images:[]};
  const blocks=Array.isArray(content)?content as {type?:string;text?:string;data?:string;mimeType?:string}[]:[];
  return{
    text:blocks.filter(b=>b.type==='text').map(b=>b.text??'').join('\n'),
    images:blocks.filter(b=>b.type==='image'&&b.data&&b.mimeType).map(b=>({type:'image',data:b.data,mimeType:b.mimeType})),
  };
}
const streamingSafe=new Set(['snapshot','auth','respond','abort','clearQueue','bash','abortBash','abortRetry','autoCompact','autoRetry','steeringMode','followUpMode','cacheWarming','label','exportHtml','prompt']);
async function command(action:string,args:Record<string,unknown>){
  if(!runtime)throw new Error('Runtime is still starting.');const session=runtime.session;const models=runtime.services.modelRuntime;
  if(!['snapshot','auth','respond','abort','abortBash','abortRetry'].includes(action))unchanged();
  if(action==='snapshot')return snapshot();
  if(action==='auth')return models.getProviders().map(p=>({id:p.id,name:p.name??p.id,...models.getProviderAuthStatus(p.id),oauth:Boolean(p.auth.oauth),apiKey:Boolean(p.auth.apiKey)})) as unknown as AuthProvider[];
  if(action==='respond'){const entry=interactions.get(String(args.id));if(!entry)throw new Error('INTERACTION_EXPIRED: This request has already ended.');if(entry.interaction.expiresAt&&entry.interaction.expiresAt<Date.now())throw new Error('INTERACTION_EXPIRED: Approval expired.');if(typeof args.key==='string'){entry.onKey?.(args.key);return{keptOpen:interactions.has(String(args.id))};}if(entry.interaction.kind==='select'&&args.value!==undefined&&!entry.interaction.options?.includes(String(args.value)))throw new Error('Invalid selection.');entry.resolve(args.value);return{};}
  if(action==='abort'){for(const entry of interactions.values())entry.resolve(undefined);await session.abort();publish();return{};}
  if(action==='clearQueue'){const cleared=session.clearQueue();publishState();return cleared;}
  if(action==='abortBash'){session.abortBash();publishState();return{};}
  if(action==='abortRetry'){session.abortRetry();publishState();return{};}
  if(action==='bash'){
    const cmd=String(args.command??'');if(!cmd.trim())throw new Error('Enter a bash command.');
    if(session.isBashRunning)throw new Error('RUNTIME_BUSY: A bash command is already running.');
    startBash(session,cmd,Boolean(args.excludeFromContext));return{accepted:true};
  }
  if(action==='prompt'){
    const text=String(args.text??'');if(!text.trim()&&!Array.isArray(args.images))throw new Error('Enter a message.');
    startPrompt(session,text,args.images,args.behavior as 'steer'|'followUp'|undefined);return{accepted:true};
  }
  if(action==='exportHtml'){const outPath=join(tmpdir(),'pi-export-'+randomUUID()+'.html');await session.exportToHtml(outPath);return{path:outPath};}
  if(!streamingSafe.has(action)&&session.isStreaming)throw new Error('RUNTIME_BUSY: Stop the current task before changing its runtime.');
  let resultData:Record<string,unknown>|undefined;
  let full=true;
  if(action==='model'){
    const value=String(args.model);const split=value.indexOf('/');const model=models.getModel(value.slice(0,split),value.slice(split+1));if(!model)throw new Error('Model not found.');
    const previous=session.thinkingLevel;const explicit=session.settingsManager.getModelThinkingLevel(model.provider,model.id);
    await session.setModel(model,{persist:args.persist===true});
    if(!session.supportsThinking()&&explicit===undefined&&previous!=='off'&&thinkingLevels(session).includes(previous))setThinkingLevel(session,previous as ThinkingLevel,false);
    refreshModels();full=false;
  }
  else if(action==='cycleModel'){const cycled=await session.cycleModel(args.direction==='backward'?'backward':'forward',{persist:args.persist===true});refreshModels();resultData=cycled?{model:cycled.model.provider+'/'+cycled.model.id,thinking:cycled.thinkingLevel,isScoped:cycled.isScoped}:{};full=false;}
  else if(action==='thinking'){const level=String(args.thinking);if(!THINKING_LEVELS.includes(level as ThinkingLevel))throw new Error('Unsupported thinking level.');setThinkingLevel(session,level as ThinkingLevel,args.persist===true);full=false;}
  else if(action==='cycleThinking'){const level=session.cycleThinkingLevel({persist:args.persist===true});resultData=level?{level}:{};full=false;}
  else if(action==='setTools'){const tools=Array.isArray(args.tools)?args.tools.filter((t):t is string=>typeof t==='string'):[];session.setActiveToolsByName(tools);full=false;}
  else if(action==='autoCompact'){session.setAutoCompactionEnabled(Boolean(args.enabled));full=false;}
  else if(action==='autoRetry'){session.setAutoRetryEnabled(Boolean(args.enabled));full=false;}
  else if(action==='steeringMode'){session.setSteeringMode(args.mode==='all'?'all':'one-at-a-time');full=false;}
  else if(action==='followUpMode'){session.setFollowUpMode(args.mode==='all'?'all':'one-at-a-time');full=false;}
  else if(action==='cacheWarming'){session.setCacheWarmingMode((args.mode==='streaming'||args.mode==='idle'?'idle'===args.mode?'idle':'streaming':'off') as CacheWarmingMode);full=false;}
  else if(action==='name'){session.setSessionName(String(args.name).trim());full=false;}
  else if(action==='label'){session.sessionManager.appendLabelChange(String(args.entryId??''),typeof args.label==='string'&&args.label.trim()?args.label.trim():undefined);}
  else if(action==='compact'){void session.compact(String(args.instructions??'')).then(()=>publish()).catch(e=>{error=errorMessage(e);emit('error',{message:error});publish();});full=false;}
  else if(action==='tree'){const result=await session.navigateTree(String(args.entryId),{summarize:args.summarize===true});if(result.cancelled)return{cancelled:true};if(result.editorText!==undefined)resultData={editorText:result.editorText};}
  else if(action==='fork'){await runtime.fork(String(args.entryId),{position:args.position==='at'?'at':'before'});refreshModels();}
  else if(action==='clone'){const leafId=session.sessionManager.getLeafId();if(!leafId)throw new Error('Cannot clone an empty session.');await runtime.fork(leafId,{position:'at'});refreshModels();}
  else if(action==='newSession'){const res=await runtime.newSession();if(res.cancelled)return{cancelled:true};refreshModels();}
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
  else if(action==='reload'){await session.reload({beforeSessionStart:()=>{statuses={};clearWidgets();}});refreshModels();}
  else if(action==='apiKey'){await models.login(String(args.provider),'api_key',{prompt:async()=>String(args.key),notify:()=>{}});refreshModels();}
  else if(action==='logout'){await models.logout(String(args.provider));refreshModels();}
  else if(action==='login'){
    void models.login(String(args.provider),'oauth',{prompt:async p=>{const labels=p.type==='select'?p.options.map(o=>o.label):undefined;const value=await ask(p.type==='select'?'select':'input',p.message,{options:labels,prefill:'placeholder' in p?String(p.placeholder??''):''},{signal:p.signal});if(value===undefined)throw new Error('Authentication cancelled');return p.type==='select'?p.options.find(o=>o.label===value)?.id??String(value):String(value);},notify:event=>{const e=event as unknown as Record<string,unknown>;if(typeof e.url==='string')emit('status',{oauthUrl:e.url});else if(typeof e.verificationUri==='string')emit('status',{oauthUrl:e.verificationUri,notification:{message:'Authorization code: '+String(e.userCode),type:'info'}});else emit('status',{notification:{message:String(e.message??'Authentication in progress'),type:'info'}});}}).then(()=>{refreshModels();publish();}).catch(e=>{emit('error',{message:errorMessage(e)});schedule(false);});
    full=false;
  } else throw new Error('Unknown runtime operation: '+action);
  if(full)publish();else publishState();
  return resultData??{};
}
process.on('message',async(message:{requestId:string;action:string;args:Record<string,unknown>})=>{
  try{const result=message.action==='init'?await initialize(message.args as unknown as Parameters<typeof initialize>[0]):message.action==='shutdown'?await shutdown():await command(message.action,message.args);send({requestId:message.requestId,result});}catch(e){const messageText=errorMessage(e);send({requestId:message.requestId,error:messageText});if(!runtime||message.action==='init'){initializing=false;error=messageText;publish();}}
});
async function shutdown(){closed=true;clearInterval(poll);clearTimeout(refresh);clearWidgets();for(const entry of [...interactions.values()])entry.resolve(undefined);await runtime?.session.abort();await runtime?.dispose();unsubscribe?.();setTimeout(()=>process.disconnect?.(),10).unref();}
process.on('disconnect',()=>{void shutdown();});