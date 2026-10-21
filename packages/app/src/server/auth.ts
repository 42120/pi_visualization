import {randomBytes,randomUUID,createHash,timingSafeEqual} from 'node:crypto';
import type {IncomingMessage} from 'node:http';
import type {Device,Scope} from '@pi-webui/sdk/protocol';
import {Store} from './store.js';
import {assert,ApiError} from './errors.js';
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const same=(a:string,b:string)=>timingSafeEqual(Buffer.from(hash(a)),Buffer.from(hash(b)));
type StoredDevice=Device & {hash:string};
export class Auth {
  readonly bootstrap: string; readonly hostId: string;
  private store: Store<{hostId:string; bootstrap:string; devices:StoredDevice[]}>;
  private pairs=new Map<string,{scopes:Scope[]; expiresAt:number; name?:string}>();
  private attempts=new Map<string,{count:number; reset:number}>();
  tickets=new Map<string,{deviceId:string; expiresAt:number}>();
  constructor(directory:string,token?:string) { this.store=new Store(directory,'devices.json',{hostId:randomUUID(),bootstrap:randomBytes(32).toString('base64url'),devices:[]}); this.hostId=this.store.value.hostId; this.bootstrap=token??this.store.value.bootstrap; this.store.save(); }
  get cookieName(){return 'pi_webui_'+this.hostId.replace(/-/g,'');}
  connect(credential:string,name:string,ip:string) {
    const attempt=this.attempts.get(ip); const now=Date.now();
    if(attempt && attempt.reset>now && attempt.count>=10)throw new ApiError('RATE_LIMITED','Too many pairing attempts. Try again in one minute.',429);
    const pair=this.pairs.get(credential); let scopes:Scope[];
    if(same(credential,this.bootstrap))scopes=['read','operate','approve','admin'];
    else if(pair && pair.expiresAt>now){scopes=pair.scopes;this.pairs.delete(credential);}
    else {this.attempts.set(ip,{count:attempt && attempt.reset>now?attempt.count+1:1,reset:attempt && attempt.reset>now?attempt.reset:now+60000}); throw new ApiError('UNAUTHORIZED','Connection key or pairing code is invalid or expired.',401);}
    const token=randomBytes(32).toString('base64url');
    const device:StoredDevice={id:randomUUID(),name:name.slice(0,100)||'Browser',scopes,createdAt:now,lastSeen:now,hash:hash(token)};
    this.store.value.devices.push(device);this.store.save(); return {device:this.public(device),token};
  }
  authenticate(req:IncomingMessage): Device {
    const bearer=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    const cookies=req.headers.cookie?.split(';').map(s=>s.trim())??[];
    const prefix=this.cookieName+'=';
    const cookie=cookies.find(s=>s.startsWith(prefix))?.slice(prefix.length)??cookies.find(s=>s.startsWith('pi_webui='))?.slice(9);
    const key=bearer??cookie;
    const device=key?this.store.value.devices.find(d=>same(d.hash,hash(key))):undefined;
    assert(device,'UNAUTHORIZED','Connect this device to continue.',401); device.lastSeen=Date.now(); return this.public(device);
  }
  require(device:Device,scope:Scope){assert(device.scopes.includes(scope)||device.scopes.includes('admin'),'FORBIDDEN','This device does not have '+scope+' permission.',403);}
  list(){return this.store.value.devices.map(d=>this.public(d));}
  revoke(id:string){this.store.value.devices=this.store.value.devices.filter(d=>d.id!==id);this.store.save();for(const[ticket,v]of this.tickets)if(v.deviceId===id)this.tickets.delete(ticket);}
  exists(id:string){return this.store.value.devices.some(d=>d.id===id);}
  issue(scopes:Scope[],name?:string){assert(scopes.every(s=>['read','operate','approve','admin'].includes(s)),'INVALID_SCOPE','Unknown permission');const code=randomBytes(8).toString('hex').toUpperCase();const expiresAt=Date.now()+300000;this.pairs.set(code,{scopes:[...new Set<Scope>(['read',...scopes])],expiresAt,name});return{code,expiresAt};}
  ticket(device:Device){const ticket=randomBytes(24).toString('base64url');for(const[k,v]of this.tickets)if(v.expiresAt<Date.now())this.tickets.delete(k);this.tickets.set(ticket,{deviceId:device.id,expiresAt:Date.now()+30000});return ticket;}
  consume(ticket:string){const data=this.tickets.get(ticket);this.tickets.delete(ticket);assert(data&&data.expiresAt>Date.now()&&this.exists(data.deviceId),'UNAUTHORIZED','WebSocket ticket expired.',401);return this.list().find(d=>d.id===data.deviceId)!;}
  private public({hash:_,...device}:StoredDevice):Device{return {...device};}
}
