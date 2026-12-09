import type {HostInfo,SessionInfo,Workspace} from '@pi-webui/sdk';
import Icon from './Icon';
import {folderName,sessionTitle,sortProjects,type Preferences,type ProjectSort,type ProjectView} from './workbench-state';

export function ProjectsPage({recent,sessions,current,preferences,onPreferences,onOpen,onBrowse}:{recent:Workspace[];sessions:SessionInfo[];current?:Workspace;preferences:Preferences;onPreferences:(patch:Partial<Preferences>)=>void;onOpen:(path:string)=>void;onBrowse:()=>void}){
  const recentOrder=new Map(recent.map((w,i)=>[w.cwd,i]));
  const raw=[...new Map([...recent,...(current?[current]:[]),...sessions.map(s=>({id:s.cwd,cwd:s.cwd,name:folderName(s.cwd)}))].map(project=>[project.cwd,project])).values()];
  const enriched=raw.map(project=>{
    const history=sessions.filter(s=>s.cwd===project.cwd);
    const lastModified=history.reduce((max,s)=>s.modified>max?s.modified:max,'');
    return{...project,historyCount:history.length,lastModified,recentOrder:recentOrder.get(project.cwd)??9999};
  });
  const projects=sortProjects(enriched,preferences.projectSort,preferences.projectSortDir);
  const toggleSort=(target:ProjectSort)=>{
    if(preferences.projectSort===target)onPreferences({projectSortDir:preferences.projectSortDir==='asc'?'desc':'asc'});
    else onPreferences({projectSort:target,projectSortDir:target==='name'?'asc':'desc'});
  };
  const setView=(projectView:ProjectView)=>onPreferences({projectView});
  const arrow=preferences.projectSortDir==='asc'?'↑':'↓';
  const formatTime=(iso:string)=>iso?new Date(iso).toLocaleString([],{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'尚未开始';

  return <section className="workspace-page projects-page">
    <header>
      <div><span>你的工作空间</span><h1>项目</h1><p>每个文件夹，都有自己的会话和上下文。</p></div>
      <div className="projects-header-actions">
        <div className="projects-segmented" role="group" aria-label="排序方式">
          <button type="button" className={preferences.projectSort==='recent'?'active':''} onClick={()=>toggleSort('recent')}>使用时间{preferences.projectSort==='recent'&&<small>{arrow}</small>}</button>
          <button type="button" className={preferences.projectSort==='name'?'active':''} onClick={()=>toggleSort('name')}>名称{preferences.projectSort==='name'&&<small>{arrow}</small>}</button>
        </div>
        <div className="projects-segmented" role="group" aria-label="视图模式">
          <button type="button" className={preferences.projectView==='grid'?'active':''} title="卡片视图" aria-label="卡片视图" onClick={()=>setView('grid')}><Icon name="grid" size={14}/></button>
          <button type="button" className={preferences.projectView==='list'?'active':''} title="列表视图" aria-label="列表视图" onClick={()=>setView('list')}><Icon name="tasks" size={14}/></button>
        </div>
        <button className="primary" onClick={onBrowse}><Icon name="plus" size={16}/>打开项目</button>
      </div>
    </header>
    {preferences.projectView==='list' ? <div className="project-list" role="list">
      <div className="project-list-head"><span>项目名称</span><span>路径</span><span>会话</span><span>最近使用</span><span/></div>
      {projects.map(project=><button key={project.cwd} role="listitem" className="project-list-row" onClick={()=>onOpen(project.cwd)}>
        <span className="project-list-name"><Icon name="folder" size={16}/><strong>{project.name}</strong>{current?.cwd===project.cwd&&<small>当前</small>}</span>
        <code title={project.cwd}>{project.cwd}</code>
        <span className="project-list-count">{project.historyCount} 个会话</span>
        <span className="project-list-time">{formatTime(project.lastModified)}</span>
        <Icon name="arrowRight" size={14}/>
      </button>)}
      <button type="button" className="project-list-row project-list-add" onClick={onBrowse}>
        <span className="project-list-name"><Icon name="plus" size={16}/><strong>打开其他文件夹</strong></span>
        <span className="muted">选择这台主机上的工作目录</span><span/><span/><Icon name="arrowRight" size={14}/>
      </button>
    </div> : <div className="project-cards">{projects.map(project=><button key={project.cwd} className="project-card" onClick={()=>onOpen(project.cwd)}><span className="project-card-symbol"><Icon name="folder" size={22}/></span><span className="project-card-title"><strong>{project.name}</strong>{current?.cwd===project.cwd&&<small>当前</small>}<Icon name="arrowRight" size={15}/></span><code>{project.cwd}</code><footer><span>{project.historyCount} 个会话</span><span>{project.lastModified?new Date(project.lastModified).toLocaleDateString():'尚未开始'}</span></footer></button>)}<button className="project-card project-card-add" onClick={onBrowse}><Icon name="plus" size={24}/><strong>打开其他文件夹</strong><span>选择这台主机上的工作目录</span></button></div>}
  </section>;
}

export function ActivityPage({host,sessions,onOpen,onAbort,onRelease,onNew,canOperate}:{host:HostInfo;sessions:SessionInfo[];onOpen:(id:string)=>void;onAbort:(id:string)=>void;onRelease:(id:string)=>void;onNew:()=>void;canOperate:boolean}){
  return <section className="workspace-page activity-page"><header><div><span>主机上的工作</span><h1>正在运行</h1><p>切换页面或关闭浏览器后，会话仍在主机上保留。</p></div><span className="activity-count">{host.runtimes.filter(r=>r.streaming).length} 执行中 · {host.runtimes.length} 个会话</span></header>{host.runtimes.length?<div className="activity-list">{host.runtimes.map(runtime=>{const session=sessions.find(s=>s.ref===runtime.sessionRef);return <article key={runtime.id}><div className={`activity-symbol ${runtime.streaming?'running':''}`}><Icon name={runtime.streaming?'activity':runtime.status==='error'?'warning':'chat'} size={21}/></div><button className="activity-description" onClick={()=>onOpen(runtime.id)}><strong>{runtime.name|| (session?sessionTitle(session):'新会话')}</strong><span>{folderName(runtime.cwd)}<i/>{runtime.status==='starting'?'正在准备':runtime.status==='error'?'需要处理':runtime.streaming?'正在执行':'等待下一步'}</span><code>{runtime.cwd}</code></button><div className="activity-row-actions"><button className="secondary small" onClick={()=>onOpen(runtime.id)}>打开</button>{runtime.streaming?<button className="text-button" disabled={!canOperate} onClick={()=>onAbort(runtime.id)}><Icon name="stop" size={13}/>停止</button>:<button className="text-button" disabled={!canOperate||runtime.status==='starting'} onClick={()=>onRelease(runtime.id)}>释放</button>}</div></article>;})}</div>:<div className="workspace-page-empty"><span><Icon name="activity" size={32}/></span><h2>没有进行中的工作</h2><p>发送第一条消息后，会话会出现在这里。</p><button className="secondary" onClick={onNew}><Icon name="plus" size={15}/>开始新对话</button></div>}</section>;
}
