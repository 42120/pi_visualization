import {spawnSync} from 'node:child_process';
import {cpSync,chmodSync,mkdirSync,rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
for(const workspace of ['sdk','app','web'])rmSync(new URL('../packages/'+workspace+'/dist/',import.meta.url),{recursive:true,force:true});
for(const workspace of ['packages/sdk','packages/app','packages/web']){const r=spawnSync(process.platform==='win32'?'npm.cmd':'npm',['run','build','--workspace',workspace],{cwd:root,stdio:'inherit'});if(r.status!==0){process.exitCode=r.status??1;break;}}
if(!process.exitCode){mkdirSync(new URL('../packages/app/dist/public/',import.meta.url),{recursive:true});cpSync(new URL('../packages/web/dist/',import.meta.url),new URL('../packages/app/dist/public/',import.meta.url),{recursive:true});chmodSync(new URL('../packages/app/dist/cli.js',import.meta.url),0o755);}
