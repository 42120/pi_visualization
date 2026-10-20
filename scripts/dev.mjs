import {spawn} from 'node:child_process';
const npm=process.platform==='win32'?'npm.cmd':'npm';
const build=spawn(npm,['run','build','-w','packages/sdk'],{stdio:'inherit'});
build.on('exit',code=>{if(code){process.exitCode=code;return;}const host=spawn(process.execPath,['--import','tsx','packages/app/src/cli.ts','--no-open'],{stdio:'inherit'});const web=spawn(npm,['run','dev','-w','packages/web'],{stdio:'inherit'});const stop=()=>{host.kill('SIGTERM');web.kill('SIGTERM');};process.on('SIGINT',stop);process.on('SIGTERM',stop);host.on('exit',stop);web.on('exit',stop);});
