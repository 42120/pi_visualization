import {join} from 'node:path';
import {ModelRuntime, SettingsManager} from '@earendil-works/pi-coding-agent';
import type {ConfigurationInfo} from '@pi-webui/sdk/protocol';
import {Catalog} from '../catalog/index.js';
import {assert} from '../server/errors.js';

const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

export class Configuration {
  private writes: Promise<unknown> = Promise.resolve();
  constructor(private catalog: Catalog) {}
  private settings(workspaceId: string) {
    const ws = this.catalog.getWorkspace(workspaceId);
    return SettingsManager.create(ws.cwd, this.catalog.agentDir, {projectTrusted: this.catalog.effectiveTrust(ws.cwd) === true});
  }
  private models() {
    // Do not execute extensions, refresh OAuth, or fetch network catalogs merely
    // to open settings or choose the next conversation's model.
    return ModelRuntime.create({authPath: join(this.catalog.agentDir, 'auth.json'), modelsPath: join(this.catalog.agentDir, 'models.json'), allowModelNetwork: false, refreshOnCreate: false});
  }
  async inspect(workspaceId: string): Promise<ConfigurationInfo> {
    const settings = this.settings(workspaceId);
    const runtime = await this.models();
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
      diagnostics: [...settings.drainErrors().map(() => 'Native settings could not be fully loaded. Check settings.json on the host.'), ...(runtime.getError() ? ['Native model configuration could not be fully loaded. Check models.json on the host.'] : [])],
    };
  }
  save(workspaceId: string, input: {model?: string; thinking?: string}) {
    const result = this.writes.then(async () => {
      if (input.model !== undefined) assert(input.model.length < 2048 && /^[\w.:-]+\/[^\s\x00-\x1f]+$/.test(input.model), 'INVALID_MODEL', 'Choose a provider/model identifier.');
      if (input.thinking !== undefined) assert(levels.includes(input.thinking), 'INVALID_THINKING', 'Choose a supported thinking level.');
      const ws = this.catalog.getWorkspace(workspaceId);
      const settings = SettingsManager.create(ws.cwd, this.catalog.agentDir, {projectTrusted: false});
      assert(!settings.drainErrors().length, 'CONFIGURATION_INVALID', 'Repair the native settings file before saving defaults.', 409);
      if (input.model !== undefined) {
        const split = input.model.indexOf('/'); settings.setDefaultModelAndProvider(input.model.slice(0, split), input.model.slice(split + 1));
      }
      if (input.thinking !== undefined) settings.setDefaultThinkingLevel(input.thinking as Parameters<SettingsManager['setDefaultThinkingLevel']>[0]);
      await settings.flush();
      assert(!settings.drainErrors().length, 'CONFIGURATION_SAVE_FAILED', 'Could not save native model defaults.', 500);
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
