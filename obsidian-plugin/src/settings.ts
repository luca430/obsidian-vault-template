import { Look, defaultLook, readLook } from './log/look';

export interface ResearchSettings {
  mode: 'native' | 'wsl';
  distribution: string;
  python: string;
  script: string;
  openSidebar: boolean;
  notifications: boolean;
  ribbon: boolean;
  maxLogLines: number;
  // How the Research Log looks.
  look: Look;
}

export function defaults(platform: string): ResearchSettings {
  return {
    mode: platform === 'win32' ? 'wsl' : 'native',
    distribution: '', python: '', script: '',
    openSidebar: true, notifications: true, ribbon: true, maxLogLines: 200, look: defaultLook(),
  };
}

export function loadSettings(data: unknown, platform: string): ResearchSettings {
  const result = defaults(platform);
  if (!data || typeof data !== 'object') return result;
  const value = data as Record<string, unknown>;
  if (value.mode === 'wsl' || value.mode === 'native') result.mode = value.mode;
  for (const key of ['distribution', 'python', 'script'] as const) {
    if (typeof value[key] === 'string') result[key] = value[key];
  }
  for (const key of ['openSidebar', 'notifications', 'ribbon'] as const) {
    if (typeof value[key] === 'boolean') result[key] = value[key];
  }
  if (typeof value.maxLogLines === 'number' && Number.isFinite(value.maxLogLines)) {
    result.maxLogLines = Math.max(20, Math.min(2000, Math.floor(value.maxLogLines)));
  }
  result.look = readLook(value.look);
  return result;
}

export function defaultPython(settings: ResearchSettings, platform: string): string {
  return settings.mode === 'native' && platform === 'win32'
    ? '.venv/Scripts/python.exe' : '.venv/bin/python';
}
