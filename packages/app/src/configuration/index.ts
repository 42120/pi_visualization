import {existsSync,readFileSync} from 'node:fs';
import {basename,dirname,join,relative,sep} from 'node:path';
import {DefaultPackageManager,ModelRuntime,SettingsManager} from '@earendil-works/pi-coding-agent';
import type {PackageSource} from '@earendil-works/pi-coding-agent';
import type {ConfigurationInfo,ConfigurationSaveInput,ExtensionCatalogEntry,NoticeSettings,QuietStartupMode} from '@pi-webui/sdk/protocol';
import {Catalog} from '../catalog/index.js';
import {assert} from '../server/errors.js';

const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const cacheWarmingModes = ['off', 'streaming', 'idle'] as const;
const transportModes = ['sse', 'websocket', 'websocket-cached', 'auto'] as const;
const queueModes = ['all', 'one-at-a-time'] as const;
const trustPolicies = ['always', 'never', 'ask'] as const;
const noticeKeys = ['cacheMisses', 'cacheWarming', 'compactionCosts', 'reasoningDrops'] as const;
const BUILTIN_EXTENSIONS = ['codemode', 'tool_search', 'mcp'];

function extensionDisplayName(path: string, source: string): string {
  if (source === 'builtin' && path.startsWith('builtin:')) return path.slice('builtin:'.length);
  const file = basename(path);
  const parent = basename(dirname(path));
  return parent && parent !== 'extensions' ? parent + '/' + file : file;
}

function readPackageMetadata(packageRoot: string | undefined, cache: Map<string, { name?: string; description?: string }>) {
  if (!packageRoot) return {};
  const cached = cache.get(packageRoot);
  if (cached) return cached;
  let meta: { name?: string; description?: string } = {};
  try {
    const pkgPath = join(packageRoot, 'package.json');
    if (existsSync(pkgPath)) {
      const parsed = JSON.parse(readFileSync(pkgPath, 'utf8')) as { name?: unknown; description?: unknown };
      meta = {
        name: typeof parsed.name === 'string' ? parsed.name : undefined,
        description: typeof parsed.description === 'string' ? parsed.description : undefined,
      };
    }
  } catch { /* ignore invalid package.json during inspection */ }
  cache.set(packageRoot, meta);
  return meta;
}

const stripOverridePrefix = (entry: string) => entry.startsWith('!') || entry.startsWith('+') || entry.startsWith('-') ? entry.slice(1) : entry;

export class Configuration {
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private catalog: Catalog, private hostExtensions: string[] = []) {}
  private settings(workspaceId: string) {
    const ws = this.catalog.getWorkspace(workspaceId);
    return SettingsManager.create(ws.cwd, this.catalog.agentDir, {projectTrusted: this.catalog.effectiveTrust(ws.cwd) === true});
  }
  private packageManager(cwd: string, settings: SettingsManager) {
    return new DefaultPackageManager({cwd, agentDir: this.catalog.agentDir, settingsManager: settings, commandOutput: 'capture', builtinExtensions: BUILTIN_EXTENSIONS});
  }
  private async resolveExtensions(cwd: string, settings: SettingsManager): Promise<ExtensionCatalogEntry[]> {
    const mgr = this.packageManager(cwd, settings);
    const resolved = await mgr.resolve(async () => 'skip');
    const pkgCache = new Map<string, { name?: string; description?: string }>();
    const items: ExtensionCatalogEntry[] = resolved.extensions.map(res => {
      const scope = res.metadata.source === 'builtin' ? 'builtin' : res.metadata.scope === 'project' ? 'project' : 'user';
      const origin = res.metadata.source === 'builtin' ? 'builtin' : res.metadata.origin;
      const pkg = readPackageMetadata(res.metadata.packageRoot, pkgCache);
      return {
        id: res.path,
        name: extensionDisplayName(res.path, res.metadata.source),
        path: res.path,
        enabled: res.enabled,
        configurable: true,
        scope,
        origin,
        source: res.metadata.source,
        ...(pkg.name ? { packageName: pkg.name } : {}),
        ...(pkg.description ? { packageDescription: pkg.description } : {}),
      };
    });
    if (this.hostExtensions.length > 0) {
      const seen = new Set(items.map(item => item.path));
      const hostResolved = await mgr.resolveExtensionSources(this.hostExtensions, {temporary: true});
      for (const res of hostResolved.extensions) {
        if (seen.has(res.path)) continue;
        seen.add(res.path);
        const pkg = readPackageMetadata(res.metadata.packageRoot, pkgCache);
        items.push({
          id: res.path,
          name: extensionDisplayName(res.path, res.metadata.source),
          path: res.path,
          enabled: true,
          configurable: false,
          scope: 'host',
          origin: 'host',
          source: 'host',
          ...(pkg.name ? { packageName: pkg.name } : {}),
          ...(pkg.description ? { packageDescription: pkg.description } : {}),
        });
      }
    }
    return items;
  }
  private models() {
    // Do not execute extensions, refresh OAuth, or fetch network catalogs merely
    // to open settings or choose the next conversation's model.
    return ModelRuntime.create({authPath: join(this.catalog.agentDir, 'auth.json'), modelsPath: join(this.catalog.agentDir, 'models.json'), allowModelNetwork: false, refreshOnCreate: false});
  }
  async inspect(workspaceId: string): Promise<ConfigurationInfo> {
    const ws = this.catalog.getWorkspace(workspaceId);
    const settings = this.settings(workspaceId);
    const [runtime, extensions] = await Promise.all([this.models(), this.resolveExtensions(ws.cwd, settings)]);
    const stored = new Set((await runtime.listCredentials()).map(info => info.providerId));
    const providers = runtime.getProviders().map(provider => {
      const status = runtime.getProviderAuthStatus(provider.id);
      return {id: provider.id, name: provider.name || provider.id, configured: status.configured || stored.has(provider.id), source: stored.has(provider.id) ? 'stored' : status.source, oauth: Boolean(provider.auth.oauth), apiKey: Boolean(provider.auth.apiKey)};
    });
    const configured = new Set(providers.filter(p => p.configured).map(p => p.id));
    return {
      models: runtime.getModels().map(model => ({id: model.id, provider: model.provider, name: model.name, qualifiedId: model.provider + '/' + model.id, contextWindow: model.contextWindow, reasoning: model.reasoning, available: configured.has(model.provider), thinkingLevels: levels.filter(level => level !== 'xhigh' && level !== 'max' || model.thinkingLevelMap?.[level as 'xhigh' | 'max'] != null)})),
      providers,
      defaultModel: settings.getDefaultProvider() && settings.getDefaultModel() ? settings.getDefaultProvider() + '/' + settings.getDefaultModel() : '',
      thinking: settings.getDefaultThinkingLevel() ?? 'medium',
      cacheWarming: settings.getCacheWarmingMode(),
      transport: settings.getTransport(),
      autoCompact: settings.getCompactionEnabled(),
      autoRetry: settings.getRetryEnabled(),
      steeringMode: settings.getSteeringMode(),
      followUpMode: settings.getFollowUpMode(),
      defaultProjectTrust: settings.getDefaultProjectTrust(),
      quietStartup: settings.getQuietStartup(),
      notices: settings.getNotices(),
      extensions,
      diagnostics: [...settings.drainErrors().map(() => 'Native settings could not be fully loaded. Check settings.json on the host.'), ...(runtime.getError() ? ['Native model configuration could not be fully loaded. Check models.json on the host.'] : [])],
    };
  }
  save(workspaceId: string, input: ConfigurationSaveInput) {
    const result = this.writes.then(async () => {
      if (input.model !== undefined) assert(input.model.length < 2048 && /^[\w.:-]+\/[^\s\x00-\x1f]+$/.test(input.model), 'INVALID_MODEL', 'Choose a provider/model identifier.');
      if (input.thinking !== undefined) assert(levels.includes(input.thinking), 'INVALID_THINKING', 'Choose a supported thinking level.');
      if (input.cacheWarming !== undefined) assert(cacheWarmingModes.includes(input.cacheWarming), 'INVALID_ARGUMENT', 'Choose a valid cache warming mode.');
      if (input.transport !== undefined) assert(transportModes.includes(input.transport), 'INVALID_ARGUMENT', 'Choose a valid transport mode.');
      if (input.steeringMode !== undefined) assert(queueModes.includes(input.steeringMode), 'INVALID_ARGUMENT', 'Choose a valid steering mode.');
      if (input.followUpMode !== undefined) assert(queueModes.includes(input.followUpMode), 'INVALID_ARGUMENT', 'Choose a valid follow-up mode.');
      if (input.defaultProjectTrust !== undefined) assert(trustPolicies.includes(input.defaultProjectTrust), 'INVALID_ARGUMENT', 'Choose a valid project trust policy.');
      if (input.quietStartup !== undefined) assert(typeof input.quietStartup === 'boolean' || input.quietStartup === 'header', 'INVALID_ARGUMENT', 'Choose a valid startup verbosity mode.');
      const ws = this.catalog.getWorkspace(workspaceId);
      const settings = SettingsManager.create(ws.cwd, this.catalog.agentDir, {projectTrusted: false});
      assert(!settings.drainErrors().length, 'CONFIGURATION_INVALID', 'Repair the native settings file before saving defaults.', 409);
      if (input.model !== undefined) {
        const split = input.model.indexOf('/'); settings.setDefaultModelAndProvider(input.model.slice(0, split), input.model.slice(split + 1));
      }
      if (input.thinking !== undefined) settings.setDefaultThinkingLevel(input.thinking as Parameters<SettingsManager['setDefaultThinkingLevel']>[0]);
      if (input.cacheWarming !== undefined) settings.setCacheWarmingMode(input.cacheWarming);
      if (input.transport !== undefined) settings.setTransport(input.transport);
      if (input.autoCompact !== undefined) settings.setCompactionEnabled(Boolean(input.autoCompact));
      if (input.autoRetry !== undefined) settings.setRetryEnabled(Boolean(input.autoRetry));
      if (input.steeringMode !== undefined) settings.setSteeringMode(input.steeringMode);
      if (input.followUpMode !== undefined) settings.setFollowUpMode(input.followUpMode);
      if (input.defaultProjectTrust !== undefined) settings.setDefaultProjectTrust(input.defaultProjectTrust);
      if (input.quietStartup !== undefined) settings.setQuietStartup(input.quietStartup as QuietStartupMode);
      if (input.notices) {
        for (const key of noticeKeys) {
          const value = input.notices[key as keyof NoticeSettings];
          if (typeof value === 'boolean') settings.setNotice(key, value);
        }
      }
      await settings.flush();
      assert(!settings.drainErrors().length, 'CONFIGURATION_SAVE_FAILED', 'Could not save native model defaults.', 500);
      return this.inspect(workspaceId);
    });
    this.writes = result.catch(() => {}); return result;
  }
  setExtensionEnabled(workspaceId: string, extensionPath: string, enabled: boolean) {
    const result = this.writes.then(async () => {
      const ws = this.catalog.getWorkspace(workspaceId);
      const trusted = this.catalog.effectiveTrust(ws.cwd) === true;
      const settings = SettingsManager.create(ws.cwd, this.catalog.agentDir, {projectTrusted: trusted});
      assert(!settings.drainErrors().length, 'CONFIGURATION_INVALID', 'Repair the native settings file before modifying extension startup.', 409);
      const mgr = this.packageManager(ws.cwd, settings);
      const resolved = await mgr.resolve(async () => 'skip');
      const item = resolved.extensions.find(entry => entry.path === extensionPath);
      assert(item, 'EXTENSION_NOT_FOUND', 'Extension not found in native Pi configuration.', 404);
      const scope = item.metadata.scope === 'project' ? 'project' : 'user';
      if (scope === 'project') assert(trusted, 'PROJECT_UNTRUSTED', 'Trust the project before changing project extension settings.', 403);
      const scopeSettings = scope === 'project' ? settings.getProjectSettings() : settings.getGlobalSettings();
      const marker = enabled ? '+' : '-';
      if (item.metadata.origin === 'package') {
        const packages = [...(scopeSettings.packages ?? [])] as PackageSource[];
        const pkgIndex = packages.findIndex(pkg => (typeof pkg === 'string' ? pkg : pkg.source) === item.metadata.source);
        assert(pkgIndex !== -1, 'EXTENSION_PACKAGE_NOT_FOUND', 'Configured package not found in settings.', 404);
        const currentPkg = packages[pkgIndex];
        const nextPkg = typeof currentPkg === 'string' ? { source: currentPkg } : { ...currentPkg };
        const baseDir = item.metadata.baseDir ?? dirname(item.path);
        const pattern = relative(baseDir, item.path).split(sep).join('/');
        const updated = (nextPkg.extensions ?? []).filter(entry => stripOverridePrefix(entry) !== pattern);
        updated.push(marker + pattern);
        nextPkg.extensions = updated;
        packages[pkgIndex] = nextPkg;
        if (scope === 'project') settings.setProjectPackages(packages);
        else settings.setPackages(packages);
      } else {
        const baseDir = item.metadata.baseDir ?? (scope === 'project' ? join(ws.cwd, '.pi') : this.catalog.agentDir);
        const pattern = item.metadata.source === 'builtin' ? item.path : relative(baseDir, item.path).split(sep).join('/');
        const updated = (scopeSettings.extensions ?? []).filter(entry => stripOverridePrefix(entry) !== pattern);
        updated.push(marker + pattern);
        if (scope === 'project') settings.setProjectExtensionPaths(updated);
        else settings.setExtensionPaths(updated);
      }
      await settings.flush();
      assert(!settings.drainErrors().length, 'CONFIGURATION_SAVE_FAILED', 'Could not save extension startup setting.', 500);
      return this.inspect(workspaceId);
    });
    this.writes = result.catch(() => {}); return result;
  }
  async setKey(workspaceId: string, provider: string, key: string) {
    this.catalog.getWorkspace(workspaceId);
    assert(key.trim().length > 0 && key.length <= 32768, 'INVALID_KEY', 'Enter a provider key.');
    const runtime = await this.models();
    assert(runtime.getProvider(provider)?.auth.apiKey, 'AUTH_UNAVAILABLE', 'This provider requires its native login flow.');
    await runtime.login(provider, 'api_key', {prompt: async () => key, notify: () => {}});
    return this.inspect(workspaceId);
  }
}
