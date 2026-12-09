import {randomBytes,randomUUID,createHash,createHmac,scryptSync,timingSafeEqual} from 'node:crypto';
import type {IncomingMessage} from 'node:http';
import type {ApiKeyInfo,AuthMethodsInfo,AuthSecurityInfo,Device,Scope,TotpSetupInfo} from '@pi-webui/sdk/protocol';
import {Store} from './store.js';
import {assert,ApiError} from './errors.js';
const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const same=(a:string,b:string)=>timingSafeEqual(Buffer.from(hash(a)),Buffer.from(hash(b)));
const BASE32_ALPHABET='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function encodeBase32(bytes:Buffer):string{
  let bits=0,value=0,out='';
  for(const b of bytes){value=(value<<8)|b;bits+=8;while(bits>=5){out+=BASE32_ALPHABET[(value>>>(bits-5))&31];bits-=5;}}
  if(bits>0)out+=BASE32_ALPHABET[(value<<(5-bits))&31];
  return out;
}
function decodeBase32(secret:string):Buffer{
  const cleaned=secret.toUpperCase().replace(/[\s=]+/g,'');
  let bits=0,value=0;const out:number[]=[];
  for(const ch of cleaned){
    const idx=BASE32_ALPHABET.indexOf(ch);
    assert(idx>=0,'INVALID_TOTP_SECRET','Invalid Base32 TOTP secret.');
    value=(value<<5)|idx;bits+=5;
    if(bits>=8){out.push((value>>>(bits-8))&255);bits-=8;}
  }
  return Buffer.from(out);
}
function hotp(key:Buffer,counter:number):string{
  const buf=Buffer.alloc(8);buf.writeBigUInt64BE(BigInt(counter));
  const hmac=createHmac('sha1',key).update(buf).digest();
  const offset=hmac[hmac.length-1]&0x0f;
  const bin=((hmac[offset]&0x7f)<<24)|((hmac[offset+1]&0xff)<<16)|((hmac[offset+2]&0xff)<<8)|(hmac[offset+3]&0xff);
  return String(bin%1000000).padStart(6,'0');
}
export function verifyTotpCode(secret:string,code:string,now=Date.now()):boolean{
  const normalized=code.replace(/\s+/g,'');
  if(!/^\d{6}$/.test(normalized))return false;
  const key=decodeBase32(secret);
  const step=Math.floor(now/1000/30);
  for(const delta of[-1,0,1]){
    if(timingSafeEqual(Buffer.from(hotp(key,step+delta)),Buffer.from(normalized)))return true;
  }
  return false;
}
type StoredDevice=Device & {hash:string};
type StoredPassword={salt:string; hash:string; updatedAt:number};
type StoredTotp={secret?:string; enabled:boolean; pendingSecret?:string; updatedAt:number};
type StoredApiKey=ApiKeyInfo & {hash:string};
export class Auth {
  readonly bootstrap: string; readonly hostId: string;
  private store: Store<{hostId:string; bootstrap:string; devices:StoredDevice[]; password?:StoredPassword; totp?:StoredTotp; apiKeys?:StoredApiKey[]}>;
  private pairs=new Map<string,{scopes:Scope[]; expiresAt:number; name?:string}>();
  private attempts=new Map<string,{count:number; reset:number}>();
  tickets=new Map<string,{deviceId:string; expiresAt:number}>();
  constructor(directory:string,token?:string) { this.store=new Store(directory,'devices.json',{hostId:randomUUID(),bootstrap:randomBytes(32).toString('base64url'),devices:[]}); this.hostId=this.store.value.hostId; this.bootstrap=token??this.store.value.bootstrap; this.store.save(); }
  get cookieName(){return 'pi_webui_'+this.hostId.replace(/-/g,'');}
  methods():AuthMethodsInfo{return{connectionKeyEnabled:true,passwordEnabled:Boolean(this.store.value.password),totpRequiredForPassword:Boolean(this.store.value.totp?.enabled)};}
  security():AuthSecurityInfo{return{passwordEnabled:Boolean(this.store.value.password),totpEnabled:Boolean(this.store.value.totp?.enabled),totpPending:Boolean(this.store.value.totp?.pendingSecret),apiKeys:(this.store.value.apiKeys??[]).map(({hash:_,...item})=>({...item}))};}
  private checkRateLimit(ip:string,now:number){
    const attempt=this.attempts.get(ip);
    if(attempt && attempt.reset>now && attempt.count>=10)throw new ApiError('RATE_LIMITED','Too many authentication attempts. Try again in one minute.',429);
    return attempt;
  }
  private failAttempt(ip:string,now:number,attempt?:{count:number;reset:number}){
    this.attempts.set(ip,{count:attempt && attempt.reset>now?attempt.count+1:1,reset:attempt && attempt.reset>now?attempt.reset:now+60000});
  }
  private issueDeviceSession(scopes:Scope[],name:string,now:number){
    const token=randomBytes(32).toString('base64url');
    const device:StoredDevice={id:randomUUID(),name:name.slice(0,100)||'Browser',scopes,createdAt:now,lastSeen:now,hash:hash(token)};
    this.store.value.devices.push(device);this.store.save(); return {device:this.public(device),token};
  }
  connect(credential:string,name:string,ip:string) {
    const now=Date.now();const attempt=this.checkRateLimit(ip,now);
    const pair=this.pairs.get(credential); let scopes:Scope[];
    const keyMatch=(this.store.value.apiKeys??[]).find(k=>same(k.hash,hash(credential)));
    if(same(credential,this.bootstrap))scopes=['read','operate','approve','admin'];
    else if(pair && pair.expiresAt>now){scopes=pair.scopes;this.pairs.delete(credential);}
    else if(keyMatch){scopes=keyMatch.scopes;keyMatch.lastSeen=now;}
    else {this.failAttempt(ip,now,attempt); throw new ApiError('UNAUTHORIZED','Connection key, API key, or pairing code is invalid or expired.',401);}
    return this.issueDeviceSession(scopes,name,now);
  }
  connectWithPassword(password:string,totp:string|undefined,name:string,ip:string){
    const now=Date.now();const attempt=this.checkRateLimit(ip,now);
    const stored=this.store.value.password;
    if(!stored){this.failAttempt(ip,now,attempt);throw new ApiError('PASSWORD_NOT_CONFIGURED','Password login is not enabled on this host.',401);}
    const derived=scryptSync(password,stored.salt,64);const expected=Buffer.from(stored.hash,'hex');
    if(derived.length!==expected.length||!timingSafeEqual(derived,expected)){this.failAttempt(ip,now,attempt);throw new ApiError('UNAUTHORIZED','Invalid password or verification code.',401);}
    if(this.store.value.totp?.enabled&&this.store.value.totp.secret){
      if(!totp?.trim())throw new ApiError('TOTP_REQUIRED','Enter your 6-digit TOTP authenticator code.',401);
      if(!verifyTotpCode(this.store.value.totp.secret,totp,now)){this.failAttempt(ip,now,attempt);throw new ApiError('UNAUTHORIZED','Invalid password or verification code.',401);}
    }
    return this.issueDeviceSession(['read','operate','approve','admin'],name,now);
  }
  setPassword(newPassword:string,currentPassword?:string):AuthSecurityInfo{
    const existing=this.store.value.password;
    if(existing&&currentPassword!==undefined){
      const derived=scryptSync(currentPassword,existing.salt,64);const expected=Buffer.from(existing.hash,'hex');
      assert(derived.length===expected.length&&timingSafeEqual(derived,expected),'INVALID_PASSWORD','Current password does not match.',403);
    }
    if(!newPassword){delete this.store.value.password;this.store.save();return this.security();}
    assert(newPassword.length>=6&&newPassword.length<=256,'INVALID_PASSWORD','Password must be between 6 and 256 characters.');
    const salt=randomBytes(16).toString('hex');
    this.store.value.password={salt,hash:scryptSync(newPassword,salt,64).toString('hex'),updatedAt:Date.now()};
    this.store.save();return this.security();
  }
  setupTotp(accountLabel='Pi WebUI'):TotpSetupInfo{
    const secret=encodeBase32(randomBytes(20));
    const current=this.store.value.totp;
    this.store.value.totp={...(current?.enabled&&current.secret?{secret:current.secret,enabled:true}:{enabled:false}),pendingSecret:secret,updatedAt:Date.now()};
    this.store.save();
    return{secret,otpauthUrl:'otpauth://totp/'+encodeURIComponent('Pi WebUI:'+accountLabel)+'?secret='+secret+'&issuer='+encodeURIComponent('Pi WebUI')};
  }
  verifyTotp(code:string):AuthSecurityInfo{
    const pending=this.store.value.totp?.pendingSecret;
    assert(pending,'TOTP_NOT_PENDING','Generate a TOTP setup key before verifying.');
    assert(verifyTotpCode(pending,code),'INVALID_TOTP','Verification code is invalid or expired.');
    this.store.value.totp={secret:pending,enabled:true,updatedAt:Date.now()};
    this.store.save();return this.security();
  }
  disableTotp():AuthSecurityInfo{
    delete this.store.value.totp;this.store.save();return this.security();
  }
  createKey(name:string,scopes:Scope[]):ApiKeyInfo & {key:string}{
    assert(Array.isArray(scopes)&&scopes.length>0&&scopes.every(s=>['read','operate','approve','admin'].includes(s)),'INVALID_SCOPE','Select valid permissions for this key.');
    const normalizedScopes=[...new Set<Scope>(['read',...scopes])];
    const key='piw_'+randomBytes(24).toString('base64url');
    const entry:StoredApiKey={id:randomUUID(),name:name.trim().slice(0,80)||'API Key',prefix:key.slice(0,10)+'…',hash:hash(key),scopes:normalizedScopes,createdAt:Date.now()};
    this.store.value.apiKeys=[...(this.store.value.apiKeys??[]),entry];
    this.store.save();
    const {hash:_,...publicEntry}=entry;
    return {...publicEntry,key};
  }
  revokeKey(id:string){
    this.store.value.apiKeys=(this.store.value.apiKeys??[]).filter(k=>k.id!==id);
    this.store.save();
    const keyDeviceId='key:'+id;
    for(const[ticket,v]of this.tickets)if(v.deviceId===keyDeviceId)this.tickets.delete(ticket);
  }
  authenticate(req:IncomingMessage): Device {
    const bearer=req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
    const cookies=req.headers.cookie?.split(';').map(s=>s.trim())??[];
    const prefix=this.cookieName+'=';
    const cookie=cookies.find(s=>s.startsWith(prefix))?.slice(prefix.length)??cookies.find(s=>s.startsWith('pi_webui='))?.slice(9);
    const key=bearer??cookie;
    if(key){
      const device=this.store.value.devices.find(d=>same(d.hash,hash(key)));
      if(device){device.lastSeen=Date.now(); return this.public(device);}
      const apiKey=(this.store.value.apiKeys??[]).find(k=>same(k.hash,hash(key)));
      if(apiKey){apiKey.lastSeen=Date.now(); return {id:'key:'+apiKey.id,name:'Key: '+apiKey.name,scopes:apiKey.scopes,createdAt:apiKey.createdAt,lastSeen:apiKey.lastSeen};}
    }
    throw new ApiError('UNAUTHORIZED','Connect this device to continue.',401);
  }
  require(device:Device,scope:Scope){assert(device.scopes.includes(scope)||device.scopes.includes('admin'),'FORBIDDEN','This device does not have '+scope+' permission.',403);}
  list(){return this.store.value.devices.map(d=>this.public(d));}
  revoke(id:string){this.store.value.devices=this.store.value.devices.filter(d=>d.id!==id);this.store.save();for(const[ticket,v]of this.tickets)if(v.deviceId===id)this.tickets.delete(ticket);}
  exists(id:string){return this.store.value.devices.some(d=>d.id===id)||(id.startsWith('key:')&&(this.store.value.apiKeys??[]).some(k=>'key:'+k.id===id));}
  private findById(id:string):Device|undefined{
    const device=this.store.value.devices.find(d=>d.id===id);
    if(device)return this.public(device);
    if(id.startsWith('key:')){
      const k=(this.store.value.apiKeys??[]).find(item=>'key:'+item.id===id);
      if(k)return {id,name:'Key: '+k.name,scopes:k.scopes,createdAt:k.createdAt,lastSeen:k.lastSeen??k.createdAt};
    }
    return undefined;
  }
  issue(scopes:Scope[],name?:string){assert(scopes.every(s=>['read','operate','approve','admin'].includes(s)),'INVALID_SCOPE','Unknown permission');const code=randomBytes(8).toString('hex').toUpperCase();const expiresAt=Date.now()+300000;this.pairs.set(code,{scopes:[...new Set<Scope>(['read',...scopes])],expiresAt,name});return{code,expiresAt};}
  ticket(device:Device){const ticket=randomBytes(24).toString('base64url');for(const[k,v]of this.tickets)if(v.expiresAt<Date.now())this.tickets.delete(k);this.tickets.set(ticket,{deviceId:device.id,expiresAt:Date.now()+30000});return ticket;}
  consume(ticket:string){const data=this.tickets.get(ticket);this.tickets.delete(ticket);const target=data?this.findById(data.deviceId):undefined;assert(data&&data.expiresAt>Date.now()&&target,'UNAUTHORIZED','WebSocket ticket expired.',401);return target;}
  private public({hash:_,...device}:StoredDevice):Device{return {...device};}
}
