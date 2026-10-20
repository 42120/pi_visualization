import {mkdirSync,readFileSync,writeFileSync,renameSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
export class Store<T> {
  readonly path: string;
  value: T;
  constructor(directory: string, name: string, initial: T) {
    mkdirSync(directory,{recursive:true,mode:0o700}); this.path=join(directory,name);
    try { this.value=JSON.parse(readFileSync(this.path,'utf8')) as T; } catch (error) { if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error; this.value=initial; }
  }
  save() { const temp=this.path+'.'+randomUUID()+'.tmp'; writeFileSync(temp,JSON.stringify(this.value,null,2),{mode:0o600}); renameSync(temp,this.path); }
}
