import { create } from 'zustand';
import { storage } from './deviceStore';

export interface FavoriteAction {
  id: string;
  label: string;
  icon?: string;
  action: string;
  payload: any;
  color?: string;
  source?: 'system' | 'remote' | 'app';
}

export interface RecentAction {
  id: string;
  label: string;
  action: string;
  payload: any;
  at: number;
}

export interface QuickApp {
  appId: string;
  name: string;
}

interface SettingsState {
  trackpadSensitivity: number;
  gyroSensitivity: number;
  invertScroll: boolean;
  haptics: boolean;
  showGestureHints: boolean;
  screenFps: number;
  screenQuality: number;
  screenScale: number;
  clipboardAutoSync: boolean;
  keepScreenAwake: boolean;
  reconnectAutomatically: boolean;
  autoConnectOnLaunch: boolean;
  favorites: FavoriteAction[];
  recentActions: RecentAction[];
  quickApps: QuickApp[];

  load: () => void;
  patch: (patch: Partial<Omit<SettingsState, 'load' | 'patch' | 'toggleFavorite' | 'isFavorite' | 'recordRecent' | 'addQuickApp' | 'removeQuickApp'>>) => void;
  toggleFavorite: (action: FavoriteAction) => void;
  isFavorite: (id: string) => boolean;
  recordRecent: (action: Omit<RecentAction, 'at'>) => void;
  addQuickApp: (app: QuickApp) => void;
  removeQuickApp: (appId: string) => void;
}

const KEY = 'jd.settings.v1';

interface Persisted {
  trackpadSensitivity?: number;
  gyroSensitivity?: number;
  invertScroll?: boolean;
  haptics?: boolean;
  showGestureHints?: boolean;
  screenFps?: number;
  screenQuality?: number;
  screenScale?: number;
  clipboardAutoSync?: boolean;
  keepScreenAwake?: boolean;
  reconnectAutomatically?: boolean;
  autoConnectOnLaunch?: boolean;
  favorites?: FavoriteAction[];
  recentActions?: RecentAction[];
  quickApps?: QuickApp[];
}

const DEFAULTS = {
  trackpadSensitivity: 1.5,
  gyroSensitivity: 50,
  invertScroll: false,
  haptics: true,
  showGestureHints: true,
  screenFps: 12,
  screenQuality: 60,
  screenScale: 0.5,
  clipboardAutoSync: false,
  keepScreenAwake: false,
  reconnectAutomatically: true,
  autoConnectOnLaunch: false,
  favorites: [] as FavoriteAction[],
  recentActions: [] as RecentAction[],
  quickApps: [] as QuickApp[],
};

function read(): Persisted {
  try {
    const raw = storage.getString(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function write(state: SettingsState): void {
  try {
    storage.set(KEY, JSON.stringify({
      trackpadSensitivity: state.trackpadSensitivity,
      gyroSensitivity: state.gyroSensitivity,
      invertScroll: state.invertScroll,
      haptics: state.haptics,
      showGestureHints: state.showGestureHints,
      screenFps: state.screenFps,
      screenQuality: state.screenQuality,
      screenScale: state.screenScale,
      clipboardAutoSync: state.clipboardAutoSync,
      keepScreenAwake: state.keepScreenAwake,
      reconnectAutomatically: state.reconnectAutomatically,
      autoConnectOnLaunch: state.autoConnectOnLaunch,
      favorites: state.favorites,
      recentActions: state.recentActions.slice(0, 12),
      quickApps: state.quickApps.slice(0, 8),
    }));
  } catch (error) {
    console.warn('[Settings] Persist failed:', error);
  }
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  ...DEFAULTS,

  load: () => {

    const persisted = read();
    set({
      ...DEFAULTS,
      ...persisted,
      trackpadSensitivity: clampNumber(persisted.trackpadSensitivity, 0.5, 5, DEFAULTS.trackpadSensitivity),
      gyroSensitivity: clampNumber(persisted.gyroSensitivity, 10, 100, DEFAULTS.gyroSensitivity),
      screenFps: clampNumber(persisted.screenFps, 1, 30, DEFAULTS.screenFps),
      screenQuality: clampNumber(persisted.screenQuality, 10, 95, DEFAULTS.screenQuality),
      screenScale: clampNumber(persisted.screenScale, 0.2, 1, DEFAULTS.screenScale),
      favorites: Array.isArray(persisted.favorites) ? persisted.favorites.slice(0, 30) : [],
      recentActions: Array.isArray(persisted.recentActions) ? persisted.recentActions.slice(0, 12) : [],
      quickApps: Array.isArray(persisted.quickApps) ? persisted.quickApps.slice(0, 8) : [],
    });
  },

  patch: (patch) => {
    set(patch as any);
    write(get());
  },

  toggleFavorite: (action) => {
    const favorites = get().favorites;
    const exists = favorites.some(f => f.id === action.id);
    const next = exists ? favorites.filter(f => f.id !== action.id) : [action, ...favorites].slice(0, 30);
    set({ favorites: next });
    write(get());
  },

  isFavorite: (id) => get().favorites.some(f => f.id === id),

  recordRecent: (action) => {
    const filtered = get().recentActions.filter(r => r.id !== action.id);
    const next = [{ ...action, at: Date.now() }, ...filtered].slice(0, 12);
    set({ recentActions: next });
    write(get());
  },

  addQuickApp: (app) => {
    const next = [app, ...get().quickApps.filter(a => a.appId !== app.appId)].slice(0, 8);
    set({ quickApps: next });
    write(get());
  },

  removeQuickApp: (appId) => {
    set({ quickApps: get().quickApps.filter(a => a.appId !== appId) });
    write(get());
  },
}));

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
