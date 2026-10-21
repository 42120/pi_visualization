import {createHash, randomUUID} from 'node:crypto';
import {existsSync, statSync} from 'node:fs';
import {lstat, mkdir, readFile, readdir, readlink, realpath, rename, stat, writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {basename, dirname, join, matchesGlob, relative, resolve} from 'node:path';
import {loadProjectContextFiles, loadSkills, SettingsManager} from '@earendil-works/pi-coding-agent';
import type {LoadSkillsResult} from '@earendil-works/pi-coding-agent';
import type {ManagedResource, NativeResourceState, ResourceCatalog, ResourceDocument, ResourceSource, ResourceVersion} from '@pi-webui/sdk/protocol';
import {Catalog, identity, inside} from '../catalog/index.js';
import {assert} from '../server/errors.js';

type Source = ResourceSource & {boundary: string; settingsBase: string; skillPath: string; automatic: boolean};
type RecordEntry = {resource: ManagedResource; source: Source};
const revision = (content: string) => createHash('sha256').update(content).digest('hex');
const limit = 512 * 1024;

// Match the native +/- exact-path and !glob resource settings. We always write
// absolute +/- paths, leaving existing user patterns and other settings intact.
export function skillEnabled(path: string, patterns: string[], base: string) {
  const targets = [path, basename(path), relative(base, path), dirname(path), basename(dirname(path)), relative(base, dirname(path))];
  const exact = (p: string) => path === resolve(base, p) || basename(path) === 'SKILL.md' && dirname(path) === resolve(base, p);
  let enabled = !patterns.some(p => p.startsWith('!') && targets.some(t => matchesGlob(t, p.slice(1))));
  if (patterns.some(p => p.startsWith('+') && exact(p.slice(1)))) enabled = true;
  if (patterns.some(p => p.startsWith('-') && exact(p.slice(1)))) enabled = false;
  return enabled;
}

export const defaultUserDirs = () => [join(homedir(), '.agents'), join(homedir(), '.agent')];

// Native Pi already loads ~/.agents. Recompute compatibility/custom roots on
// native reload so registration changes take effect in existing sessions too.
export function extraUserSkills(base: LoadSkillsResult, userDirs: string[], settings: SettingsManager): LoadSkillsResult {
  const result = {skills: [...base.skills], diagnostics: [...base.diagnostics]};
  const paths = new Set(base.skills.map(s => s.filePath));
  const names = new Set(base.skills.map(s => s.name));
  for (const path of userDirs.filter(p => resolve(p) !== join(homedir(), '.agents'))) {
    const dir = join(path, 'skills');
    if (!existsSync(dir)) continue;
    const extra = loadSkills({cwd: path, agentDir: path, skillPaths: [dir], includeDefaults: false});
    result.diagnostics.push(...extra.diagnostics);
    for (const skill of extra.skills) {
      if (!skillEnabled(skill.filePath, settings.getGlobalSettings().skills ?? [], path) || paths.has(skill.filePath)) continue;
      if (names.has(skill.name)) {result.diagnostics.push({type: 'warning', path: skill.filePath, message: `Skill name ${skill.name} is already loaded; compatibility resource skipped.`}); continue;}
      paths.add(skill.filePath); names.add(skill.name); result.skills.push(skill);
    }
  }
  return result;
}

async function canonicalFuture(path: string): Promise<string> {
  try {return await realpath(path);} catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const entry = await lstat(path).catch((failure: NodeJS.ErrnoException) => {if (failure.code !== 'ENOENT') throw failure; return undefined;});
    if (entry?.isSymbolicLink()) return canonicalFuture(resolve(dirname(path), await readlink(path)));
    const parent = dirname(path);
    if (parent === path) throw error;
    return join(await canonicalFuture(parent), basename(path));
  }
}

export class Resources {
  readonly userDirs: string[];
  private records = new Map<string, RecordEntry>();
  private workspaceRecords = new Map<string, Set<string>>();
  private loadedResources = new Map<string, {state: NativeResourceState; runtimeId: string}>();
  private writes: Promise<unknown> = Promise.resolve();
  private backupDir: string;

  constructor(readonly catalog: Catalog, userDirs = defaultUserDirs()) {
    this.userDirs = userDirs.map(p => resolve(p));
    this.backupDir = join(catalog.stateDir, 'resource-backups');
  }
  private serial<T>(work: () => Promise<T>) {
    const result = this.writes.then(work);
    this.writes = result.catch(() => {});
    return result;
  }
  private settings(cwd: string) {return SettingsManager.create(cwd, this.catalog.agentDir, {projectTrusted: true});}
  clearLoaded(workspaceId: string) {this.loadedResources.delete(workspaceId);}
  private async guard(entry: RecordEntry) {
    const root = await canonicalFuture(entry.source.skillPath && entry.resource.kind === 'skill' ? entry.source.skillPath : entry.source.path);
    const boundary = await canonicalFuture(entry.source.boundary);
    const target = await canonicalFuture(entry.resource.path);
    assert(inside(boundary, root) && inside(root, target), 'RESOURCE_SYMLINK_ESCAPE', 'Resource link leaves its declared source directory.', 403);
    assert(!inside(this.catalog.stateDir, target) && /\.md$/i.test(target), 'PRIVATE_PATH', 'Only declared Markdown resources can be managed.', 403);
    return target;
  }
  private async sources(workspaceId: string): Promise<Source[]> {
    const ws = this.catalog.getWorkspace(workspaceId);
    const result: Source[] = [];
    const add = (path: string, label: string, scope: Source['scope'], boundary: string, skillPath = join(path, 'skills'), automatic = true) => {
      if (result.some(s => s.path === path && s.skillPath === skillPath)) return;
      result.push({id: identity(automatic ? path : 'skill-source:' + skillPath), path, label, scope, boundary, skillPath, settingsBase: automatic ? path : scope === 'user' ? this.catalog.agentDir : join(ws.cwd, '.pi'), automatic, exists: existsSync(path), writable: scope !== 'package', canCreateSkill: scope !== 'package' && automatic});
    };
    add(this.catalog.agentDir, 'Pi 用户资源', 'user', this.catalog.agentDir);
    for (const path of this.userDirs) add(path, basename(path) + ' 用户资源', 'user', path);
    add(join(ws.cwd, '.pi'), '项目 Pi 资源', 'project', ws.cwd);
    add(join(ws.cwd, '.agents'), '项目 Skills', 'project', ws.cwd);
    let parent = dirname(ws.cwd);
    while (parent !== dirname(parent)) {
      if (this.userDirs.includes(join(parent, '.agents'))) break;
      if (existsSync(join(parent, '.agents', 'skills'))) add(join(parent, '.agents'), '上级项目 Skills', 'project', parent);
      parent = dirname(parent);
    }
    const settings = this.settings(ws.cwd);
    for (const [scope, values, base] of [
      ['user', settings.getGlobalSettings().skills ?? [], this.catalog.agentDir],
      ['project', settings.getProjectSettings().skills ?? [], join(ws.cwd, '.pi')],
    ] as const) {
      for (const value of values) {
        if (/^[!+\-]|[*?{}]/.test(value)) continue;
        const path = resolve(base, value.replace(/^~(?=$|\/)/, homedir()));
        if (!existsSync(path)) continue;
        const directory = statSync(path).isDirectory() ? path : dirname(path);
        add(directory, '配置的 Skill 路径 · ' + basename(path), scope, directory, path, false);
      }
    }
    return result;
  }
  async list(workspaceId: string, loaded?: NativeResourceState, runtimeId?: string): Promise<ResourceCatalog> {
    if (loaded && runtimeId) this.loadedResources.set(workspaceId, {state: loaded, runtimeId});
    const active = this.loadedResources.get(workspaceId);
    loaded ??= active?.state;
    runtimeId ??= active?.runtimeId;
    const ws = this.catalog.getWorkspace(workspaceId);
    const sources = await this.sources(workspaceId);
    const settings = this.settings(ws.cwd);
    const skills: ManagedResource[] = [], instructions: ManagedResource[] = [], diagnostics: string[] = [];
    const nativeContext = new Set(loadProjectContextFiles({cwd: ws.cwd, agentDir: this.catalog.agentDir}).map(f => f.path));
    const ids = new Set<string>();
    const register = async (source: Source, path: string, kind: ManagedResource['kind'], name: string, description: string, problems: string[] = [], native = true) => {
      if ([...skills, ...instructions].some(r => r.path === path)) return;
      const patterns = (source.scope === 'project' ? settings.getProjectSettings() : settings.getGlobalSettings()).skills ?? [];
      const item: ManagedResource = {id: identity(path), sourceId: source.id, path, kind, name, description, exists: existsSync(path), writable: source.writable, enabled: kind !== 'skill' || skillEnabled(path, patterns, source.settingsBase), native, requiresTrust: source.scope === 'project' && this.catalog.effectiveTrust(ws.cwd) !== true && kind === 'skill', diagnostics: [...problems]};
      if (loaded) item.loaded = kind === 'skill' ? loaded.skills.some(s => s.path === path) : loaded.instructions.includes(path);
      const entry = {source, resource: item};
      try {await this.guard(entry);} catch {item.writable = false; item.diagnostics.push('Resource link leaves its managed source; preview/edit are unavailable.');}
      this.records.set(item.id, entry);
      ids.add(item.id);
      (kind === 'skill' ? skills : instructions).push(item);
    };
    for (const source of sources) {
      if (existsSync(source.skillPath)) {
        const result = loadSkills({cwd: ws.cwd, agentDir: this.catalog.agentDir, skillPaths: [source.skillPath], includeDefaults: false});
        diagnostics.push(...result.diagnostics.map(d => d.message));
        for (const skill of result.skills) await register(source, skill.filePath, 'skill', skill.name, skill.description, result.diagnostics.filter(d => d.path === skill.filePath).map(d => d.message));
        for (const problem of result.diagnostics) if (problem.path && /\.md$/i.test(problem.path) && !skills.some(s => s.path === problem.path)) await register(source, problem.path, 'skill', basename(dirname(problem.path)), '', [problem.message]);
      }
      if (!source.automatic) continue;
      for (const name of ['AGENTS.md', 'SYSTEM.md', 'APPEND_SYSTEM.md']) {
        const native = name === 'AGENTS.md' ? source.path === this.catalog.agentDir : source.path === this.catalog.agentDir || source.path === join(ws.cwd, '.pi');
        await register(source, join(source.path, name), 'instruction', name, native ? name === 'AGENTS.md' ? 'Pi 用户工作约定' : name === 'SYSTEM.md' ? 'Pi 系统指令；受信任的项目 .pi 文件优先' : 'Pi 附加系统指令；受信任的项目 .pi 文件优先' : '参考文件；由 AGENTS 或扩展引用时生效', [], native);
      }
      if (existsSync(source.path)) for (const name of await readdir(source.path)) {
        if (/^(agents(?:\.override)?|claude|system|append_system|auto_flash_system)\.md$/i.test(name)) await register(source, join(source.path, name), 'instruction', name, '用户或插件指令文件', [], nativeContext.has(join(source.path, name)));
      }
    }
    // Project-root AGENTS/SYSTEM files are editable without moving them into .pi.
    const projectSource: Source = {id: identity(ws.cwd), path: ws.cwd, label: '项目根目录指令', scope: 'project', boundary: ws.cwd, skillPath: '', settingsBase: join(ws.cwd, '.pi'), automatic: true, exists: true, writable: true, canCreateSkill: false};
    sources.push(projectSource);
    await register(projectSource, join(ws.cwd, 'AGENTS.md'), 'instruction', 'AGENTS.md', '项目工作约定，沿父目录链继承');
    await register(projectSource, join(ws.cwd, 'SYSTEM.md'), 'instruction', 'SYSTEM.md', '项目参考指令；根目录文件由 AGENTS/插件引用，Pi 默认读取 .pi/SYSTEM.md', [], false);
    for (const name of ['AGENTS.override.md', 'AGENTS.MD', 'CLAUDE.md', 'CLAUDE.MD', 'system.md', 'agents.md']) if (existsSync(join(ws.cwd, name))) await register(projectSource, join(ws.cwd, name), 'instruction', name, '项目指令文件', [], nativeContext.has(join(ws.cwd, name)));
    for (const path of nativeContext) {
      if (instructions.some(i => i.path === path)) continue;
      const source: Source = {...projectSource, id: identity(dirname(path)), path: dirname(path), boundary: dirname(path), label: '继承的指令', writable: this.catalog.roots.some(r => inside(r, path))};
      if (!sources.some(s => s.id === source.id)) sources.push(source);
      await register(source, path, 'instruction', basename(path), 'Pi 原生继承的工作约定');
    }
    for (const skill of loaded?.skills ?? []) {
      if (skills.some(s => s.path === skill.path)) continue;
      const source: Source = {...projectSource, id: identity(dirname(skill.path)), path: dirname(skill.path), boundary: dirname(skill.path), skillPath: dirname(skill.path), label: '会话扩展 / 包资源', scope: 'package', writable: false, canCreateSkill: false};
      if (!sources.some(s => s.id === source.id)) sources.push(source);
      await register(source, skill.path, 'skill', skill.name, '由当前会话的原生资源加载器提供');
    }
    this.workspaceRecords.set(workspaceId, ids);
    return {sources: sources.map(({boundary, settingsBase, skillPath, automatic, ...source}) => source), skills, instructions, diagnostics: [...new Set(diagnostics)], runtimeId};
  }
  private async entry(workspaceId: string, id: string) {
    await this.list(workspaceId);
    const entry = this.records.get(id);
    assert(entry, 'RESOURCE_NOT_FOUND', 'Resource is no longer available. Refresh its source.', 404);
    assert(this.workspaceRecords.get(workspaceId)?.has(id), 'RESOURCE_NOT_FOUND', 'Resource does not belong to this workspace.', 404);
    await this.guard(entry);
    return entry;
  }
  async read(workspaceId: string, id: string): Promise<ResourceDocument> {
    const entry = await this.entry(workspaceId, id);
    const path = await this.guard(entry);
    if (existsSync(path)) assert((await stat(path)).size <= limit, 'RESOURCE_TOO_LARGE', 'Resource exceeds 512 KB.');
    const content = existsSync(path) ? await readFile(path, 'utf8') : '';
    return {resource: {...entry.resource, exists: existsSync(path)}, content, revision: existsSync(path) ? revision(content) : 'missing'};
  }
  private async backup(path: string, content: string) {
    await mkdir(this.backupDir, {recursive: true, mode: 0o700});
    const id = randomUUID();
    await writeFile(join(this.backupDir, id + '.json'), JSON.stringify({id, path, content, createdAt: new Date().toISOString()}), {mode: 0o600});
    return id;
  }
  private async saveInner(workspaceId: string, id: string, content: string, expected: string) {
    assert(Buffer.byteLength(content) <= limit && !content.includes('\0'), 'INVALID_RESOURCE', 'Resource must be Markdown text under 512 KB.');
    const entry = await this.entry(workspaceId, id);
    assert(entry.resource.writable, 'RESOURCE_READ_ONLY', 'This resource is read-only.', 403);
    const current = await this.read(workspaceId, id);
    assert(current.revision === expected, 'RESOURCE_CONFLICT', 'The file changed elsewhere. Reload before saving.', 409);
    const path = await this.guard(entry);
    if (current.resource.exists) await this.backup(path, current.content);
    await mkdir(dirname(path), {recursive: true});
    const temp = path + '.' + randomUUID() + '.tmp';
    await writeFile(temp, content, {mode: current.resource.exists ? statSync(path).mode & 0o777 : 0o600});
    await rename(temp, path);
    return this.read(workspaceId, id);
  }
  save(workspaceId: string, id: string, content: string, expected: string) {return this.serial(() => this.saveInner(workspaceId, id, content, expected));}
  async createSkill(workspaceId: string, sourceId: string, name: string) {
    return this.serial(async () => {
      assert(/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) && name.length <= 64, 'INVALID_SKILL_NAME', 'Use a lowercase name such as code-review.');
      const source = (await this.sources(workspaceId)).find(s => s.id === sourceId);
      assert(source?.canCreateSkill && source.writable && source.automatic, 'RESOURCE_READ_ONLY', 'Choose a managed user or project source.');
      const path = join(source.skillPath, name, 'SKILL.md');
      assert(!existsSync(path), 'RESOURCE_EXISTS', 'This skill already exists.', 409);
      const item: ManagedResource = {id: identity(path), sourceId, path, kind: 'skill', name, description: '', exists: false, writable: true, enabled: true, native: true, requiresTrust: false, diagnostics: []};
      const entry = {source, resource: item}; await this.guard(entry);
      await mkdir(dirname(path), {recursive: true});
      await writeFile(path, `---\nname: ${name}\ndescription: Describe when this skill should be used.\n---\n\n# ${name}\n\nAdd the skill instructions here.\n`, {flag: 'wx', mode: 0o600});
      await this.list(workspaceId);
      return this.read(workspaceId, item.id);
    });
  }
  async setEnabled(workspaceId: string, id: string, enabled: boolean) {
    return this.serial(async () => {
      const entry = await this.entry(workspaceId, id);
      assert(entry.resource.kind === 'skill' && entry.resource.writable && entry.source.scope !== 'package', 'RESOURCE_READ_ONLY', 'This skill is read-only.', 403);
      const ws = this.catalog.getWorkspace(workspaceId);
      const settings = this.settings(ws.cwd);
      const project = entry.source.scope === 'project';
      const before = (project ? settings.getProjectSettings() : settings.getGlobalSettings()).skills ?? [];
      const paths = before.filter(p => p !== '+' + entry.resource.path && p !== '-' + entry.resource.path);
      paths.push((enabled ? '+' : '-') + entry.resource.path);
      const config = project ? join(ws.cwd, '.pi', 'settings.json') : join(this.catalog.agentDir, 'settings.json');
      assert(inside(await canonicalFuture(project ? ws.cwd : this.catalog.agentDir), await canonicalFuture(config)), 'RESOURCE_SYMLINK_ESCAPE', 'Settings link leaves its declared directory.', 403);
      assert(!settings.drainErrors().length, 'RESOURCE_SAVE_FAILED', 'Repair invalid native settings before changing skill registration.', 409);
      if (existsSync(config)) await this.backup(config, await readFile(config, 'utf8'));
      project ? settings.setProjectSkillPaths(paths) : settings.setSkillPaths(paths);
      await settings.flush();
      const errors = settings.drainErrors();
      assert(!errors.length, 'RESOURCE_SAVE_FAILED', 'Could not save native skill settings.', 500);
      return this.list(workspaceId);
    });
  }
  async versions(workspaceId: string, id: string): Promise<ResourceVersion[]> {
    const entry = await this.entry(workspaceId, id);
    const path = await this.guard(entry);
    if (!existsSync(this.backupDir)) return [];
    const versions = [];
    for (const name of await readdir(this.backupDir)) {
      if (!/^[0-9a-f-]+\.json$/.test(name)) continue;
      const backup = JSON.parse(await readFile(join(this.backupDir, name), 'utf8'));
      if (backup.path === path) versions.push({id: backup.id, createdAt: backup.createdAt, path: backup.path});
    }
    return versions.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  restore(workspaceId: string, id: string, versionId: string, expected: string) {
    return this.serial(async () => {
      assert(/^[0-9a-f-]{36}$/.test(versionId), 'RESOURCE_NOT_FOUND', 'Unknown version.', 404);
      const entry = await this.entry(workspaceId, id);
      const file = join(this.backupDir, versionId + '.json');
      assert(existsSync(file), 'RESOURCE_NOT_FOUND', 'Unknown version.', 404);
      const backup = JSON.parse(await readFile(file, 'utf8'));
      assert(backup.path === await this.guard(entry), 'RESOURCE_NOT_FOUND', 'Version belongs to another resource.', 404);
      return this.saveInner(workspaceId, id, backup.content, expected);
    });
  }
}
