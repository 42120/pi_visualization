export * from './protocol.js';
import type { HostInfo, Workspace, Directory, SessionInfo, SessionPreview, RuntimeSnapshot, HostEvent, OpenSessionInput, SubmitInput, Receipt, Device, Scope, FilePage, FileContent, AuthProvider, ResourceCatalog, ResourceDocument, ResourceVersion, ConfigurationInfo } from './protocol.js';

export class WorkbenchError extends Error {
  constructor(public code: string, message: string, public details?: unknown) { super(message); this.name = 'WorkbenchError'; }
}
export interface ClientOptions { baseUrl?: string; token?: string; fetch?: typeof fetch }
function requestId(){return globalThis.crypto.randomUUID?.() ?? Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');}
export function createWorkbenchClient(options: ClientOptions = {}) { return new WorkbenchClient(options); }
export class WorkbenchClient {
  readonly baseUrl: string;
  private token?: string;
  private fetcher: typeof fetch;
  constructor(options: ClientOptions = {}) { this.baseUrl = (options.baseUrl ?? '').replace(/\/$/, ''); this.token = options.token; this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis); }
  async request<T>(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST'): Promise<T> {
    const response = await this.fetcher(this.baseUrl + '/api/v1' + path, { method, credentials: 'include', headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(this.token ? { authorization: 'Bearer ' + this.token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = await response.json();
    if (!response.ok) throw new WorkbenchError(data.error?.code ?? 'HTTP_ERROR', data.error?.message ?? 'HTTP ' + response.status, data.error?.details);
    return data as T;
  }
  async connect(credential: string, name = 'Browser') { const result = await this.request<{device: Device; token: string}>('/connect', { credential, name }); this.token = result.token; return result; }
  async logout() { await this.request('/logout', {}); this.token = undefined; }
  host = { describe: () => this.request<HostInfo>('/host'), preferences: () => this.request<{recent: Workspace[]; settings: Record<string, unknown>}>('/preferences'), savePreferences: (settings: Record<string, unknown>) => this.request('/preferences', { settings }) };
  workspaces = { browse: (path?: string) => this.request<Directory>('/directories' + (path ? '?path=' + encodeURIComponent(path) : '')), open: (path: string) => this.request<Workspace>('/workspaces', {path}), recent: () => this.request<Workspace[]>('/workspaces') };
  sessions = {
    rename: (ref: string, name: string, modified?: string) => this.request<SessionInfo>('/sessions/' + encodeURIComponent(ref), {name, modified}),
    list: (workspaceId?: string, query = '') => this.request<SessionInfo[]>('/sessions?workspaceId=' + encodeURIComponent(workspaceId ?? '') + '&q=' + encodeURIComponent(query)),
    preview: (ref: string) => this.request<SessionPreview>('/sessions/' + encodeURIComponent(ref)),
    open: (input: OpenSessionInput) => this.request<RuntimeSnapshot>('/runtimes', input),
    snapshot: (id: string) => this.request<RuntimeSnapshot>('/runtimes/' + id),
    release: (id: string) => this.request('/runtimes/' + id, undefined, 'DELETE'),
    command: (runtimeId: string, action: string, args: Record<string, unknown> = {}, commandId: string = requestId()) => this.request<Receipt>('/runtimes/' + runtimeId + '/commands', {action, args, requestId:commandId}),
  };
  execution = { submit: ({runtimeId, requestId, ...args}: SubmitInput) => this.sessions.command(runtimeId, 'prompt', args, requestId), abort: (id: string) => this.sessions.command(id, 'abort'), setModel: (id: string, model: string) => this.sessions.command(id, 'model', {model}), setThinking: (id: string, thinking: string) => this.sessions.command(id, 'thinking', {thinking}) };
  interactions = { respond: (runtimeId: string, id: string, value?: string | boolean) => this.request('/runtimes/' + runtimeId + '/interactions/' + id, {value}) };
  devices = { list: () => this.request<Device[]>('/devices'), pair: (scopes: Scope[], name?: string) => this.request<{code: string; expiresAt: number}>('/devices/pairing', {scopes, name}), revoke: (id: string) => this.request('/devices/' + id, undefined, 'DELETE') };
  files = { list: (workspaceId: string, path = '') => this.request<FilePage>('/files?workspaceId=' + workspaceId + '&path=' + encodeURIComponent(path)), read: (workspaceId: string, path: string) => this.request<FileContent>('/file?workspaceId=' + workspaceId + '&path=' + encodeURIComponent(path)) };
  resources = {
    list: (workspaceId: string, runtimeId?: string) => this.request<ResourceCatalog>('/resources?workspaceId=' + encodeURIComponent(workspaceId) + (runtimeId ? '&runtimeId=' + encodeURIComponent(runtimeId) : '')),
    read: (workspaceId: string, id: string) => this.request<ResourceDocument>('/resources/' + encodeURIComponent(id) + '?workspaceId=' + encodeURIComponent(workspaceId)),
    save: (workspaceId: string, id: string, content: string, revision: string) => this.request<ResourceDocument>('/resources/' + encodeURIComponent(id), {workspaceId, content, revision}),
    createSkill: (workspaceId: string, sourceId: string, name: string) => this.request<ResourceDocument>('/resources/skills', {workspaceId, sourceId, name}),
    setEnabled: (workspaceId: string, id: string, enabled: boolean) => this.request<ResourceCatalog>('/resources/' + encodeURIComponent(id) + '/enabled', {workspaceId, enabled}),
    versions: (workspaceId: string, id: string) => this.request<ResourceVersion[]>('/resources/' + encodeURIComponent(id) + '/versions?workspaceId=' + encodeURIComponent(workspaceId)),
    restore: (workspaceId: string, id: string, versionId: string, revision: string) => this.request<ResourceDocument>('/resources/' + encodeURIComponent(id) + '/restore', {workspaceId, versionId, revision}),
  };
  configuration = {
    describe: (workspaceId: string) => this.request<ConfigurationInfo>('/configuration?workspaceId=' + encodeURIComponent(workspaceId)),
    saveDefaults: (workspaceId: string, defaults: {model?: string; thinking?: string}) => this.request<ConfigurationInfo>('/configuration', {workspaceId, ...defaults}),
    setKey: (workspaceId: string, provider: string, key: string) => this.request<ConfigurationInfo>('/configuration/key', {workspaceId, provider, key}),
  };
  auth = { list: (id: string) => this.request<AuthProvider[]>('/runtimes/' + id + '/auth'), setKey: (id: string, provider: string, key: string) => this.sessions.command(id, 'apiKey', {provider, key}), login: (id: string, provider: string) => this.sessions.command(id, 'login', {provider}), logout: (id: string, provider: string) => this.sessions.command(id, 'logout', {provider}) };
  subscribe(runtimeId: string, listener: (event: HostEvent) => void, onConnection?: (connected: boolean) => void) {
    let stopped = false; let socket: WebSocket | undefined; let timer: ReturnType<typeof setTimeout>; let cursor = ''; let attempts = 0;
    const connect = async () => {
      try {
        const {ticket} = await this.request<{ticket: string}>('/events/ticket', {});
        if (stopped) return;
        const base = this.baseUrl || globalThis.location?.origin;
        if (!base) throw new WorkbenchError('BASE_URL_REQUIRED', 'Set baseUrl outside a browser');
        const url = new URL(base + '/api/v1/events'); url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'; url.searchParams.set('runtimeId', runtimeId); url.searchParams.set('ticket', ticket); if (cursor) url.searchParams.set('cursor', cursor);
        socket = new WebSocket(url);
        socket.onopen = () => { if(stopped){socket?.close();return;} attempts = 0; onConnection?.(true); };
        socket.onmessage = (message) => { if(stopped)return; const event = JSON.parse(String(message.data)) as HostEvent; cursor = event.streamId + ':' + event.seq; listener(event); };
        socket.onclose = retry;
        socket.onerror = () => socket?.close();
      } catch { retry(); }
    };
    const retry = () => { if(stopped)return; onConnection?.(false); timer = setTimeout(connect, Math.min(1000 * 2 ** attempts++, 15000)); };
    void connect(); return () => { stopped = true; clearTimeout(timer); socket?.close(); };
  }
}
