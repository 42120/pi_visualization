import type {SessionInfo} from '@pi-webui/sdk';

export type Surface = 'chat' | 'projects' | 'customize' | 'activity' | 'settings';
export type ProjectView = 'grid' | 'list';
export type ProjectSort = 'recent' | 'name';
export type SortDirection = 'asc' | 'desc';
export interface Preferences {theme: 'light' | 'dark' | 'system'; density: 'comfortable' | 'compact'; fontSize: 'default' | 'large'; enterBehavior: 'send' | 'newline'; sidebarCollapsed: boolean; projectView: ProjectView; projectSort: ProjectSort; projectSortDir: SortDirection; pinnedSessions: string[]; archivedSessions: string[]; favoriteModels: string[]}
export const defaultPreferences: Preferences = {theme: 'light', density: 'comfortable', fontSize: 'default', enterBehavior: 'send', sidebarCollapsed: false, projectView: 'grid', projectSort: 'recent', projectSortDir: 'desc', pinnedSessions: [], archivedSessions: [], favoriteModels: []};
export function preferencesFrom(value: Record<string, unknown>): Preferences {
  const list = (key: string) => Array.isArray(value[key]) ? [...new Set((value[key] as unknown[]).filter((v): v is string => typeof v === 'string'))].slice(0, 2000) : [];
  const projectSort: ProjectSort = value.projectSort === 'name' ? 'name' : 'recent';
  const projectSortDir: SortDirection = value.projectSortDir === 'asc' || value.projectSortDir === 'desc' ? value.projectSortDir : projectSort === 'name' ? 'asc' : 'desc';
  return {theme: ['light','dark','system'].includes(String(value.theme)) ? value.theme as Preferences['theme'] : 'light', density: value.density === 'compact' ? 'compact' : 'comfortable', fontSize: value.fontSize === 'large' ? 'large' : 'default', enterBehavior: value.enterBehavior === 'newline' ? 'newline' : 'send', sidebarCollapsed: value.sidebarCollapsed === true, projectView: value.projectView === 'list' ? 'list' : 'grid', projectSort, projectSortDir, pinnedSessions: list('pinnedSessions'), archivedSessions: list('archivedSessions'), favoriteModels: list('favoriteModels')};
}
export function sortProjects<T extends {name: string; cwd: string; lastModified?: string; recentOrder?: number}>(projects: T[], sort: ProjectSort, direction: SortDirection): T[] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...projects].sort((a, b) => {
    if (sort === 'name') {
      const cmp = a.name.localeCompare(b.name, undefined, {sensitivity: 'base'}) || a.cwd.localeCompare(b.cwd);
      return cmp * factor;
    }
    const ta = a.lastModified ?? '';
    const tb = b.lastModified ?? '';
    if (ta !== tb) {
      if (!ta) return direction === 'desc' ? 1 : -1;
      if (!tb) return direction === 'desc' ? -1 : 1;
      return ta.localeCompare(tb) * factor;
    }
    return ((a.recentOrder ?? 9999) - (b.recentOrder ?? 9999)) * (direction === 'desc' ? 1 : -1);
  });
}
export function organizeSession(preferences: Preferences, ref: string, action: 'pin' | 'archive') {
  const key = action === 'pin' ? 'pinnedSessions' : 'archivedSessions';
  const other = action === 'pin' ? 'archivedSessions' : 'pinnedSessions';
  const enabled = !preferences[key].includes(ref);
  return {[key]: enabled ? [ref, ...preferences[key]] : preferences[key].filter(id => id !== ref), [other]: enabled ? preferences[other].filter(id => id !== ref) : preferences[other]} as Pick<Preferences, 'pinnedSessions' | 'archivedSessions'>;
}
export function sessionGroups(sessions: SessionInfo[], preferences: Preferences, archived = false, now = new Date()) {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const groups: {label: string; items: SessionInfo[]}[] = ['置顶', '今天', '昨天', '过去 7 天', '更早'].map(label => ({label, items: []}));
  for (const session of [...sessions].sort((a,b) => b.modified.localeCompare(a.modified))) {
    if (preferences.archivedSessions.includes(session.ref) !== archived) continue;
    const date = new Date(session.modified).getTime();
    const group = !archived && preferences.pinnedSessions.includes(session.ref) ? 0 : date >= midnight ? 1 : date >= midnight - 86400000 ? 2 : date >= midnight - 7 * 86400000 ? 3 : 4;
    groups[group].items.push(session);
  }
  return groups.filter(group => group.items.length);
}
export function sessionTitle(session: Pick<SessionInfo,'name'|'firstMessage'>) {return session.name?.trim() || session.firstMessage.trim().slice(0, 45) || '未命名会话';}
export function folderName(path: string) {return path.split(/[\\/]/).filter(Boolean).at(-1) || path;}
export function searchText(query: string, value: string) {return query.toLocaleLowerCase().trim().split(/\s+/).every(word => value.toLocaleLowerCase().includes(word));}

export interface DraftAttachment {name: string; mimeType: string; data: string}
export interface Draft {text: string; attachments: DraftAttachment[]}
export type Drafts = Record<string, Draft>;
export function updateDraft(drafts: Drafts, key: string, value: Partial<Draft>): Drafts {return {...drafts, [key]: {...(drafts[key] ?? {text: '', attachments: []}), ...value}};}
export function serializeDrafts(drafts: Drafts) {return JSON.stringify(Object.fromEntries(Object.entries(drafts).filter(([,draft]) => draft.text).slice(-60).map(([key,draft]) => [key,{text:draft.text,attachments:[]}])));}
export function restoreDrafts(raw: string | null): Drafts {
  try {const parsed = JSON.parse(raw || '{}'); return Object.fromEntries(Object.entries(parsed).filter(([,v]) => v && typeof v === 'object' && typeof (v as Draft).text === 'string').map(([key,v]) => [key,{text:(v as Draft).text.slice(0,200000),attachments:[]}]));} catch {return {};}
}
