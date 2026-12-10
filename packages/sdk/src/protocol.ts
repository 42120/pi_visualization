export type Scope = 'read' | 'operate' | 'approve' | 'admin';
export interface Device { id: string; name: string; scopes: Scope[]; createdAt: number; lastSeen: number }
export interface ApiKeyInfo { id: string; name: string; prefix: string; scopes: Scope[]; createdAt: number; lastSeen?: number }
export interface AuthMethodsInfo { connectionKeyEnabled: boolean; passwordEnabled: boolean; totpRequiredForPassword: boolean }
export interface AuthSecurityInfo { passwordEnabled: boolean; totpEnabled: boolean; totpPending: boolean; apiKeys: ApiKeyInfo[] }
export interface TotpSetupInfo { secret: string; otpauthUrl: string }
export interface HostNetworkConfig { host: string; port: number; allowInsecure: boolean; allowedOrigins: string[]; tlsCert?: string; tlsKey?: string }
export interface HostNetworkStatus { config: HostNetworkConfig; active: { url: string; host: string; port: number; tls: boolean; allowInsecure: boolean; allowedOrigins: string[] }; restartRequired: boolean }
export interface HostInfo { protocolVersion: 1; hostId: string; name: string; version: string; piVersion: string; initialCwd: string; homeDir?: string; agentDir: string; roots: string[]; device: Device; runtimes: RuntimeSummary[]; historyLocations: string[] }
export interface Workspace { id: string; cwd: string; name: string; sessionDir: string; trusted: boolean | null; needsTrust: boolean }
export interface DirectoryPreview { sessionCount: number; latestSessionAt?: string; isGitRepo: boolean; hasPiConfig: boolean; markers: string[]; readmeSnippet?: string }
export interface Directory { path: string; parent: string | null; directories: { name: string; path: string; isProject?: boolean; sessionCount?: number }[]; files?: { name: string; size: number }[]; roots: string[]; preview?: DirectoryPreview }
export interface DirectoryMatchResult { matches: string[] }
export interface SessionInfo { ref: string; id: string; cwd: string; name?: string; created: string; modified: string; messageCount: number; firstMessage: string; runtimeId?: string; parentSessionPath?: string }
export interface ContentBlock { type: string; text?: string; thinking?: string; data?: string; mimeType?: string; id?: string; name?: string; arguments?: Record<string, unknown>; [key: string]: unknown }
export interface TranscriptMessage { role: string; content: string | ContentBlock[]; timestamp?: number; toolCallId?: string; toolName?: string; isError?: boolean; customType?: string; usage?: Record<string, unknown>; bashCommand?: string; exitCode?: number; cancelled?: boolean; truncated?: boolean; fullOutputPath?: string; fullOutputError?: string; excludeFromContext?: boolean; [key: string]: unknown }
export interface TreeNode { id: string; parentId: string | null; type: string; role?: string; text: string; label?: string; timestamp?: string }
export interface SessionPreview { session: SessionInfo; messages: TranscriptMessage[]; tree: TreeNode[]; leafId: string | null; model?: string; thinking?: string }
export interface ModelInfo { id: string; provider: string; name: string; qualifiedId: string; contextWindow: number; reasoning: boolean; available: boolean; thinkingLevels?: string[] }
export type CacheWarmingMode = 'off' | 'streaming' | 'idle';
export type TransportMode = 'sse' | 'websocket' | 'websocket-cached' | 'auto';
export type QueueDeliveryMode = 'all' | 'one-at-a-time';
export type ProjectTrustPolicy = 'always' | 'never' | 'ask';
export type QuietStartupMode = boolean | 'header';
export interface NoticeSettings { cacheMisses: boolean; cacheWarming: boolean; compactionCosts: boolean; reasoningDrops: boolean }
export interface ExtensionFeatureItem { name: string; label?: string; description?: string }
export interface ExtensionCatalogEntry { id: string; name: string; path: string; enabled: boolean; configurable: boolean; scope: 'user' | 'project' | 'builtin' | 'host'; origin: 'package' | 'top-level' | 'builtin' | 'host'; source: string; packageName?: string; packageDescription?: string }
export interface ConfigurationInfo { models: ModelInfo[]; providers: AuthProvider[]; defaultModel: string; thinking: string; diagnostics: string[]; cacheWarming?: CacheWarmingMode; transport?: TransportMode; autoCompact?: boolean; autoRetry?: boolean; steeringMode?: QueueDeliveryMode; followUpMode?: QueueDeliveryMode; defaultProjectTrust?: ProjectTrustPolicy; quietStartup?: QuietStartupMode; notices?: NoticeSettings; extensions?: ExtensionCatalogEntry[] }
export interface ConfigurationSaveInput { model?: string; thinking?: string; cacheWarming?: CacheWarmingMode; transport?: TransportMode; autoCompact?: boolean; autoRetry?: boolean; steeringMode?: QueueDeliveryMode; followUpMode?: QueueDeliveryMode; defaultProjectTrust?: ProjectTrustPolicy; quietStartup?: QuietStartupMode; notices?: Partial<NoticeSettings> }
export interface TokenUsage { input: number; output: number; cacheRead: number; cacheWrite: number; total: number }
export interface ContextUsage { tokens: number | null; contextWindow: number; percent: number | null }
export interface SessionUsage { userMessages?: number; assistantMessages?: number; toolCalls?: number; toolResults?: number; totalMessages?: number; tokens?: Partial<TokenUsage> & { total?: number }; cost?: number; contextUsage?: ContextUsage }
export interface ExtensionInfo { path: string; tools: string[]; commands: string[]; toolDetails?: ExtensionFeatureItem[]; commandDetails?: ExtensionFeatureItem[]; shortcuts?: string[]; flags?: string[] }
export interface PluginPanel { id: string; jobId?: string; ownerSessionId?: string; createdAt?: number; updatedAt?: number; belongsToCurrentSession?: boolean; title: string; status: string; progress?: number; currentStep?: string; conclusion?: string; detail?: string; notes?: string[] }
export interface Interaction { id: string; runtimeId: string; kind: 'select' | 'confirm' | 'input' | 'editor' | 'oauth' | 'custom'; title: string; message?: string; options?: string[]; prefill?: string; placeholder?: string; expiresAt?: number; createdAt: number; url?: string; blockedKind?: string }
export interface RuntimeSummary { id: string; sessionId: string; cwd: string; name?: string; streaming: boolean; status: 'starting' | 'idle' | 'running' | 'error'; sessionRef?: string }
export interface AuthProvider { id: string; name: string; configured: boolean; source?: string; oauth: boolean; apiKey?: boolean }
export interface NativeResourceState { skills: {name: string; path: string}[]; instructions: string[] }
export interface RuntimeSnapshot extends RuntimeSummary { messages: TranscriptMessage[]; model: string; thinking: string; thinkingLevels: string[]; models: ModelInfo[]; tools: { name: string; description: string }[]; activeTools?: string[]; commands: { name: string; description: string; source?: 'extension' | 'prompt' | 'skill' }[]; extensions: ExtensionInfo[]; diagnostics: string[]; statuses: Record<string, string>; widgets: Record<string, string[]>; panels: PluginPanel[]; interactions: Interaction[]; usage: SessionUsage; autoCompact?: boolean; autoRetry?: boolean; isCompacting?: boolean; isRetrying?: boolean; bashRunning?: boolean; steeringMode?: QueueDeliveryMode; followUpMode?: QueueDeliveryMode; cacheWarming?: CacheWarmingMode; tree: TreeNode[]; leafId: string | null; streamId: string; seq: number; error?: string; resources?: NativeResourceState; queue?: {steering: string[]; followUp: string[]} }
export interface HostEvent { streamId: string; seq: number; type: 'snapshot' | 'state' | 'pi' | 'interaction' | 'interaction_resolved' | 'status' | 'error' | 'closed' | 'plugins'; runtimeId?: string; data: unknown }
export interface Receipt { requestId: string; status: 'accepted' | 'completed'; data?: unknown }
export interface SubmitInput { runtimeId: string; requestId?: string; text: string; behavior?: 'steer' | 'followUp'; images?: { type: 'image'; data: string; mimeType: string }[] }
export interface OpenSessionInput { workspaceId?: string; sessionRef?: string; trust?: boolean; model?: string; thinking?: string }
export interface FilePage { path: string; entries: { name: string; path: string; type: 'file' | 'directory'; size: number }[] }
export interface FileContent { path: string; content?: string; mimeType: string; size: number; truncated?: boolean; downloadUrl: string }
export type FileKind = 'image' | 'audio' | 'video' | 'pdf' | 'text' | 'binary';
export interface ResolvedFileInfo { requested: string; path: string; name: string; mimeType: string; kind: FileKind; size: number; downloadUrl: string; inlineUrl: string }
export type DiffFileStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked';
export interface DiffEntry { path: string; oldPath?: string; status: DiffFileStatus; staged: boolean; additions: number; deletions: number; patch: string; truncated?: boolean }
export interface WorkspaceDiff { gitAvailable: boolean; branch?: string; files: DiffEntry[]; truncated?: boolean }
export interface ResourceSource { id: string; label: string; path: string; scope: 'user' | 'project' | 'package'; exists: boolean; writable: boolean; canCreateSkill: boolean }
export interface ManagedResource { id: string; kind: 'skill' | 'instruction'; sourceId: string; path: string; name: string; description: string; exists: boolean; writable: boolean; enabled: boolean; loaded?: boolean; native: boolean; requiresTrust: boolean; diagnostics: string[] }
export interface ResourceCatalog { sources: ResourceSource[]; skills: ManagedResource[]; instructions: ManagedResource[]; diagnostics: string[]; runtimeId?: string }
export interface ResourceDocument { resource: ManagedResource; content: string; revision: string }
export interface ResourceVersion { id: string; createdAt: string; path: string }
