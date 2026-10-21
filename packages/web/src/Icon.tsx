import type { CSSProperties } from 'react';
const paths: Record<string, string> = {
  sidebar:'M9 3v18M4 3h16v18H4Z',edit:'m14 4 6 6m-7-5 3-3 6 6-3 3M4 16l-1 5 5-1L19 9l-6-6Z',
  grid:'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',activity:'M3 12h4l3-8 4 16 3-8h4',
  more:'M5 12h.01M12 12h.01M19 12h.01',pin:'m9 3 6 0-1 5 4 4v2h-5v7h-2v-7H6v-2l4-4Z',
  archive:'M3 3h18v5H3ZM5 8v13h14V8M9 12h6',star:'m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2L3 9.6l6.2-.9Z',
  spark:'m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5ZM20 2v4m-2-2h4',
  return:'M20 5v8H4m5-5-5 5 5 5',puzzle:'M9 3H3v6h3a3 3 0 1 1 0 6H3v6h6v-3a3 3 0 1 1 6 0v3h6v-6h-3a3 3 0 1 1 0-6h3V3h-6v3a3 3 0 1 1-6 0Z',
  plus: 'M12 5v14M5 12h14', search: 'm21 21-5-5M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15',
  folder: 'M3 7V5a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z',
  chat: 'M21 11.5a8.5 8.5 0 0 1-8.5 8.5H4l-2 2v-10A9.5 9.5 0 0 1 21 11.5Z',
  arrow: 'M12 19V5m-6 6 6-6 6 6', chevron: 'm9 5 7 7-7 7', down: 'm6 9 6 6 6-6',
  close: 'm6 6 12 12M6 18 18 6', menu: 'M4 6h16M4 12h16M4 18h16',
  settings: 'm12 3 2 3 3-1 2 3-2 3 2 3-2 3-3-1-2 3-2-3-3 1-2-3 2-3-2-3 2-3 3 1 2-3Zm0 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  phone: 'M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1ZM10 18h4',
  code: 'm8 6-6 6 6 6m8-12 6 6-6 6m-3-16-2 20', attach: 'm8 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9',
  stop: 'M6 6h12v12H6Z', check: 'm5 12 4 4L19 6', clock: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  file: 'M14 2H5v20h14V7l-5-5Zm0 0v6h5M8 12h8M8 16h6', branch: 'M6 3v12a4 4 0 0 0 4 4h2M6 7h8a4 4 0 0 0 4-4M3 3a3 3 0 1 0 6 0M15 3a3 3 0 1 0 6 0M12 19a3 3 0 1 0 6 0',
  terminal: 'm4 6 5 6-5 6m8 0h8', copy: 'M8 8h13v13H8ZM3 16V3h13', refresh: 'M20 7v-4l-3 3a8 8 0 1 0 3 10M20 3h-5',
  globe: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18',
  arrowRight: 'M4 12h16m-6-6 6 6-6 6', logout: 'M9 3H3v18h6m5-15 6 6-6 6m-7-6h13',
  warning: 'm12 3 10 18H2L12 3Zm0 5v6m0 3v1', tasks: 'm3 6 2 2 4-4m3 2h9M3 13l2 2 4-4m3 2h9M3 20h6m3 0h9',
};
export default function Icon({ name, size = 18, style }: { name: string; size?: number; style?: CSSProperties }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={style}><path d={paths[name] ?? paths.file} /></svg>;
}
