export type Scope = 'read' | 'operate' | 'approve' | 'admin';
export interface Device { id: string; name: string; scopes: Scope[]; createdAt: number; lastSeen: number }
export interface HostInfo { protocolVersion: 1; hostId: string; name: string; version: string; piVersion: string; initialCwd: string; agentDir: string; roots: string[]; device: Device; runtimes: RuntimeSummary[]; historyLocations: string[] }
export interface Workspace { id: string; cwd: string; name: string; sessionDir: string; trusted: boolean | null; needsTrust: boolean }
export interface Directory { path: string; parent: string | null; directories: { name: string; path: string }[]; roots: string[] }
export interface SessionInfo { ref: string; id: string; cwd: string; name?: string; created: string; modified: string; messageCount: number; firstMessage: string; runtimeId?: string; parentSessionPath?: string }
export interface ContentBlock { type: string; text?: string; thinking?: string; data?: string; mimeType?: string; id?: string; name?: string; arguments?: Record<string, unknown>; [key: string]: unknown }
export interface TranscriptMessage { role: string; content: string | ContentBlock[]; timestamp?: number; toolCallId?: string; toolName?: string; isError?: boolean; customType?: string; usage?: Record<string, unknown>; [key: string]: unknown }
export interface TreeNode { id: string; parentId: string | null; type: string; role?: string; text: string; label?: string; timestamp?: string }
export interface SessionPreview { session: SessionInfo; messages: TranscriptMessage[]; tree: TreeNode[]; leafId: string | null; model?: string; thinking?: string }
export interface ModelInfo { id: string; provider: string; name: string; qualifiedId: string; contextWindow: number; reasoning: boolean; available: boolean; thinkingLevels?: string[] }
export interface ConfigurationInfo { models: ModelInfo[]; providers: AuthProvider[]; defaultModel: string; thinking: string; diagnostics: string[] }
export interface TokenUsage { input: number; output: number; cacheRead: number; cacheWrite: number; total: number }
export interface ContextUsage { tokens: number | null; contextWindow: number; percent: number | null }
export interface SessionUsage { userMessages?: number; assistantMessages?: number; toolCalls?: number; toolResults?: number; totalMessages?: number; tokens?: Partial<TokenUsage> & { total?: number }; cost?: number; contextUsage?: ContextUsage }
export interface ExtensionInfo { path: string; tools: string[]; commands: string[] }
export interface PluginPanel { id: string; title: string; status: string; progress?: number; currentStep?: string; conclusion?: string; detail?: string; notes?: string[] }
export interface Interaction { id: string; runtimeId: string; kind: 'select' | 'confirm' | 'input' | 'editor' | 'oauth'; title: string; message?: string; options?: string[]; prefill?: string; placeholder?: string; expiresAt?: number; createdAt: number; url?: string }
export interface RuntimeSummary { id: string; sessionId: string; cwd: string; name?: string; streaming: boolean; status: 'starting' | 'idle' | 'running' | 'error'; sessionRef?: string }
export interface AuthProvider { id: string; name: string; configured: boolean; source?: string; oauth: boolean; apiKey?: boolean }
export interface NativeResourceState { skills: {name: string; path: string}[]; instructions: string[] }
export interface RuntimeSnapshot extends RuntimeSummary { messages: TranscriptMessage[]; model: string; thinking: string; thinkingLevels: string[]; models: ModelInfo[]; tools: { name: string; description: string }[]; commands: { name: string; description: string }[]; extensions: ExtensionInfo[]; diagnostics: string[]; statuses: Record<string, string>; widgets: Record<string, string[]>; panels: PluginPanel[]; interactions: Interaction[]; usage: SessionUsage; autoCompact?: boolean; tree: TreeNode[]; leafId: string | null; streamId: string; seq: number; error?: string; resources?: NativeResourceState; queue?: {steering: string[]; followUp: string[]} }
export interface HostEvent { streamId: string; seq: number; type: 'snapshot' | 'pi' | 'interaction' | 'interaction_resolved' | 'status' | 'error' | 'closed' | 'plugins'; runtimeId?: string; data: unknown }
export interface Receipt { requestId: string; status: 'accepted' | 'completed'; data?: unknown }
export interface SubmitInput { runtimeId: string; requestId?: string; text: string; behavior?: 'steer' | 'followUp'; images?: { type: 'image'; data: string; mimeType: string }[] }
export interface OpenSessionInput { workspaceId?: string; sessionRef?: string; trust?: boolean; model?: string; thinking?: string }
export interface FilePage { path: string; entries: { name: string; path: string; type: 'file' | 'directory'; size: number }[] }
export interface FileContent { path: string; content?: string; mimeType: string; size: number; truncated?: boolean; downloadUrl: string }
export interface ResourceSource { id: string; label: string; path: string; scope: 'user' | 'project' | 'package'; exists: boolean; writable: boolean; canCreateSkill: boolean }
export interface ManagedResource { id: string; kind: 'skill' | 'instruction'; sourceId: string; path: string; name: string; description: string; exists: boolean; writable: boolean; enabled: boolean; loaded?: boolean; native: boolean; requiresTrust: boolean; diagnostics: string[] }
export interface ResourceCatalog { sources: ResourceSource[]; skills: ManagedResource[]; instructions: ManagedResource[]; diagnostics: string[]; runtimeId?: string }
export interface ResourceDocument { resource: ManagedResource; content: string; revision: string }
export interface ResourceVersion { id: string; createdAt: string; path: string }
