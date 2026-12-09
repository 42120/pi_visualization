#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {resolve,join,dirname} from 'node:path';
import {homedir} from 'node:os';
import {writeFileSync,mkdirSync,readFileSync,existsSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {startServer} from './server/index.js';
const HELP=`Pi WebUI 0.1.0 — independent UI for Pi
Usage: pi-webui [serve] [directory] [options]
  --port <number>         Listen port (default 4317)
  --host <address>        Listen address (default 127.0.0.1)
  --no-open               Do not open a browser
  --agent-dir <path>      Shared Pi agent/config directory
  --state-dir <path>      UI-only private state directory
  --session-dir <path>    Native session location override
  --history-dir <path>    Additional history location (repeatable)
  --root <path>           Allowed host directory root (repeatable)
  --extension <path>      Additional Pi extension/package (repeatable)
  --token-env <name>      Read the initial connection key from this variable
  --allow-origin <url>    Allow another WebUI origin (repeatable)
  --tls-cert <path>       HTTPS certificate
  --tls-key <path>        HTTPS private key
  --allow-insecure        Allow remote HTTP on a private encrypted network
  --help                 Show help
  --version              Show version
Configuration and history are shared with Pi; the processes are independent.
`;
try{
  const{values,positionals}=parseArgs({allowPositionals:true,options:{port:{type:'string'},host:{type:'string'},'no-open':{type:'boolean'},'agent-dir':{type:'string'},'state-dir':{type:'string'},'session-dir':{type:'string'},'history-dir':{type:'string',multiple:true},root:{type:'string',multiple:true},extension:{type:'string',multiple:true},'token-env':{type:'string'},'allow-origin':{type:'string',multiple:true},'tls-cert':{type:'string'},'tls-key':{type:'string'},'allow-insecure':{type:'boolean'},help:{type:'boolean',short:'h'},version:{type:'boolean',short:'v'}}});
  if(values.help)console.log(HELP);
  else if(values.version)console.log('0.1.0');
  else{
    const positional=positionals.filter((p,i)=>!(i===0&&p==='serve'));if(positional.length>1)throw new Error('Expected one working directory.');
    const cwd=resolve(positional[0]??process.cwd());const stateDir=resolve(values['state-dir']??join(process.env.XDG_STATE_HOME??join(homedir(),'.local','state'),'pi-webui'));
    let savedHost:{host?:string;port?:number;allowInsecure?:boolean;allowedOrigins?:string[];tlsCert?:string;tlsKey?:string}={};
    const hostConfigFile=join(stateDir,'host.json');
    if(existsSync(hostConfigFile)){try{savedHost=JSON.parse(readFileSync(hostConfigFile,'utf8')) as typeof savedHost;}catch{}}
    const port=values.port===undefined?(savedHost.port??4317):Number(values.port);if(!Number.isInteger(port)||port<0||port>65535)throw new Error('Invalid port.');
    const listenHost=values.host??savedHost.host;
    const allowInsecure=values['allow-insecure']??savedHost.allowInsecure;
    const allowedOrigins=values['allow-origin']??savedHost.allowedOrigins;
    const tlsCert=values['tls-cert']??savedHost.tlsCert;
    const tlsKey=values['tls-key']??savedHost.tlsKey;
    if(Boolean(tlsCert)!==Boolean(tlsKey))throw new Error('Provide both --tls-cert and --tls-key.');
    const token=values['token-env']?process.env[values['token-env']]:undefined;if(values['token-env']&&!token)throw new Error('The connection-key environment variable is empty.');
    const host=await startServer({cwd,stateDir,port,host:listenHost,agentDir:values['agent-dir'],sessionDir:values['session-dir'],historyLocations:values['history-dir'],roots:values.root,extensions:values.extension,token,allowedOrigins,allowInsecure,tls:tlsCert?{cert:tlsCert,key:tlsKey!}:undefined});
    mkdirSync(stateDir,{recursive:true,mode:0o700});const connectionFile=join(stateDir,'connection.json');writeFileSync(connectionFile,JSON.stringify({url:host.url,connectionKey:host.auth.bootstrap},null,2),{mode:0o600});
    console.log('Pi WebUI 0.1.0\nLocal UI: '+host.url+'\nConnection details (private): '+connectionFile+'\nWorkspace: '+cwd+'\nPress Ctrl+C to stop the host.');
    if(!values['no-open']&&positionals[0]!=='serve'){
      const url=host.url+'/#token='+encodeURIComponent(host.auth.bootstrap);const command=process.platform==='darwin'?'open':process.platform==='win32'?'cmd':'xdg-open';const args=process.platform==='win32'?['/c','start','',url]:[url];
      const child=spawn(command,args,{stdio:'ignore',detached:true});child.on('error',()=>console.log('Open the Local UI URL and use the key in the private connection file.'));child.unref();
    }
    let stopping=false;const stop=async()=>{if(stopping)return;stopping=true;await host.close();};process.on('SIGINT',()=>{void stop();});process.on('SIGTERM',()=>{void stop();});
  }
}catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
