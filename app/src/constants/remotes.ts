/**
 * Built-in Remote Configurations
 * These are hardcoded defaults. Custom remotes can be created via the editor.
 */

export interface RemoteButton {
  id: string;
  label: string;
  icon?: string;       // Emoji or icon name
  action: string;      // Protocol message type (e.g. 'input.key.tap')
  payload: any;        // Message payload
  size?: '1x1' | '2x1' | '1x2' | '2x2';
  color?: string;      // Optional accent color override
}

export interface RemoteConfig {
  id: string;
  name: string;
  icon: string;
  columns: number;
  buttons: RemoteButton[];
  enabled?: boolean;
}

// ─── Custom remote types (matches daemon CustomRemoteConfig) ────────────────

export interface CustomRemoteConfig {
  id: string;
  name: string;
  icon: string;
  columns: number;
  enabled: boolean;
  buttons: RemoteButton[];
  createdAt: number;
  updatedAt: number;
}

// ─── Available action types for the button editor ───────────────────────────

export const ACTION_TYPES = [
  { id: 'input.key.tap',      label: 'Key Tap',      needsKey: true  },
  { id: 'input.key.down',     label: 'Key Down',     needsKey: true  },
  { id: 'input.key.up',       label: 'Key Up',       needsKey: true  },
  { id: 'input.shortcut',     label: 'Shortcut',     needsKeys: true },
  { id: 'input.type',         label: 'Type Text',    needsText: true },
  { id: 'input.mouse.click',  label: 'Mouse Click',  needsButton: true },
  { id: 'input.mouse.down',   label: 'Mouse Down',   needsButton: true },
  { id: 'input.mouse.up',     label: 'Mouse Up',     needsButton: true },
  { id: 'input.mouse.scroll', label: 'Mouse Scroll', needsScroll: true },
  { id: 'system.sleep',       label: 'Sleep',        isSystem: true  },
  { id: 'system.lock',        label: 'Lock',         isSystem: true  },
  { id: 'system.monitor.off', label: 'Monitors Off', isSystem: true  },
  { id: 'system.shutdown',    label: 'Shutdown',     isSystem: true  },
  { id: 'system.restart',     label: 'Restart',      isSystem: true  },
  { id: 'system.volume.up',   label: 'Volume Up',    isSystem: true  },
  { id: 'system.volume.down', label: 'Volume Down',  isSystem: true  },
  { id: 'system.volume.mute', label: 'Mute',         isSystem: true  },
  { id: 'system.media.play_pause', label: 'Play / Pause', isSystem: true },
  { id: 'system.media.next',  label: 'Next Track',   isSystem: true  },
  { id: 'system.media.previous', label: 'Previous Track', isSystem: true },
  { id: 'system.app.launch',  label: 'Launch App',   needsPath: true },
  { id: 'system.shell.exec',  label: 'Terminal Command', needsCmd: true },
] as const;

// ─── Media Remote ────────────────────────────────────────────────────────────

export const MEDIA_REMOTE: RemoteConfig = {
  id: 'media',
  name: 'Media',
  icon: 'Music',
  columns: 3,
  buttons: [
    {
      id: 'vol-up',
      label: 'Vol +',
      icon: 'Volume2',
      action: 'input.key.tap',
      payload: { key: 'volume_up' },
    },
    {
      id: 'mute',
      label: 'Mute',
      icon: 'VolumeX',
      action: 'input.key.tap',
      payload: { key: 'volume_mute' },
    },
    {
      id: 'vol-down',
      label: 'Vol −',
      icon: 'Volume1',
      action: 'input.key.tap',
      payload: { key: 'volume_down' },
    },
    {
      id: 'prev',
      label: 'Prev',
      icon: 'SkipBack',
      action: 'input.key.tap',
      payload: { key: 'media_prev' },
    },
    {
      id: 'play-pause',
      label: 'Play/Pause',
      icon: 'Play',
      action: 'input.key.tap',
      payload: { key: 'media_play_pause' },
      size: '1x1',
    },
    {
      id: 'next',
      label: 'Next',
      icon: 'SkipForward',
      action: 'input.key.tap',
      payload: { key: 'media_next' },
    },
    {
      id: 'stop',
      label: 'Stop',
      icon: 'Square',
      action: 'input.key.tap',
      payload: { key: 'media_stop' },
    },
    {
      id: 'fullscreen',
      label: 'Fullscreen',
      icon: 'Maximize',
      action: 'input.key.tap',
      payload: { key: 'f11' },
    },
    {
      id: 'screenshots',
      label: 'Screenshot',
      icon: 'Camera',
      action: 'input.key.tap',
      payload: { key: 'printscreen' },
    },
  ],
};

// ─── Presentation Remote ────────────────────────────────────────────────────

export const PRESENTATION_REMOTE: RemoteConfig = {
  id: 'presentation',
  name: 'Presentation',
  icon: 'Presentation',
  columns: 2,
  buttons: [
    {
      id: 'prev-slide',
      label: 'Previous',
      icon: 'ArrowLeft',
      action: 'input.key.tap',
      payload: { key: 'left' },
      size: '1x1',
    },
    {
      id: 'next-slide',
      label: 'Next',
      icon: 'ArrowRight',
      action: 'input.key.tap',
      payload: { key: 'right' },
      size: '1x1',
    },
    {
      id: 'start-show',
      label: 'Start Show',
      icon: 'PlaySquare',
      action: 'input.key.tap',
      payload: { key: 'f5' },
      size: '2x1',
    },
    {
      id: 'end-show',
      label: 'End Show',
      icon: 'Square',
      action: 'input.key.tap',
      payload: { key: 'escape' },
      size: '2x1',
    },
    {
      id: 'blank-screen',
      label: 'Black Screen',
      icon: 'MonitorX',
      action: 'input.key.tap',
      payload: { key: 'b' },
    },
    {
      id: 'white-screen',
      label: 'White Screen',
      icon: 'Monitor',
      action: 'input.key.tap',
      payload: { key: 'w' },
    },
  ],
};

// ─── System Shortcuts Remote ────────────────────────────────────────────────

export const SYSTEM_REMOTE: RemoteConfig = {
  id: 'system',
  name: 'System',
  icon: 'Settings',
  columns: 3,
  buttons: [
    {
      id: 'lock',
      label: 'Lock',
      icon: 'Lock',
      action: 'input.shortcut',
      payload: { keys: ['lwin', 'l'] },
    },
    {
      id: 'task-view',
      label: 'Tasks',
      icon: 'AppWindow',
      action: 'input.shortcut',
      payload: { keys: ['lwin', 'tab'] },
    },
    {
      id: 'desktop',
      label: 'Desktop',
      icon: 'Monitor',
      action: 'input.shortcut',
      payload: { keys: ['lwin', 'd'] },
    },
    {
      id: 'file-explorer',
      label: 'Files',
      icon: 'Folder',
      action: 'input.shortcut',
      payload: { keys: ['lwin', 'e'] },
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: 'Settings',
      action: 'input.shortcut',
      payload: { keys: ['lwin', 'i'] },
    },
    {
      id: 'sleep',
      label: 'Sleep',
      icon: 'Moon',
      action: 'system.sleep',
      payload: {},
      color: '#e5484d',
    },
  ],
};

// ─── Browser Remote ─────────────────────────────────────────────────────────

export const BROWSER_REMOTE: RemoteConfig = {
  id: 'browser',
  name: 'Browser',
  icon: 'Globe',
  columns: 3,
  buttons: [
    { id: 'new-tab', label: 'New tab', icon: 'Plus', action: 'input.shortcut', payload: { keys: ['ctrl', 't'] } },
    { id: 'close-tab', label: 'Close tab', icon: 'X', action: 'input.shortcut', payload: { keys: ['ctrl', 'w'] } },
    { id: 'reopen', label: 'Reopen', icon: 'RefreshCcw', action: 'input.shortcut', payload: { keys: ['ctrl', 'shift', 't'] } },
    { id: 'back', label: 'Back', icon: 'ArrowLeft', action: 'input.key.tap', payload: { key: 'browser_back' } },
    { id: 'forward', label: 'Forward', icon: 'ArrowRight', action: 'input.key.tap', payload: { key: 'browser_forward' } },
    { id: 'refresh', label: 'Refresh', icon: 'RefreshCcw', action: 'input.key.tap', payload: { key: 'browser_refresh' } },
    { id: 'address', label: 'Address bar', icon: 'Globe', action: 'input.shortcut', payload: { keys: ['ctrl', 'l'] } },
    { id: 'find', label: 'Find', icon: 'Globe', action: 'input.shortcut', payload: { keys: ['ctrl', 'f'] } },
    { id: 'bookmark', label: 'Bookmark', icon: 'Star', action: 'input.shortcut', payload: { keys: ['ctrl', 'd'] } },
    { id: 'zoom-out', label: 'Zoom −', icon: 'MonitorX', action: 'input.shortcut', payload: { keys: ['ctrl', 'minus'] } },
    { id: 'zoom-in', label: 'Zoom +', icon: 'Monitor', action: 'input.shortcut', payload: { keys: ['ctrl', 'equals'] } },
    { id: 'fullscreen', label: 'Fullscreen', icon: 'Maximize', action: 'input.key.tap', payload: { key: 'f11' } },
  ],
};

// ─── Video Remote ───────────────────────────────────────────────────────────

export const VIDEO_REMOTE: RemoteConfig = {
  id: 'video',
  name: 'Video',
  icon: 'Video',
  columns: 3,
  buttons: [
    { id: 'video-play', label: 'Play', icon: 'Play', action: 'input.key.tap', payload: { key: 'space' }, size: '2x1' },
    { id: 'video-stop', label: 'Stop', icon: 'Square', action: 'input.key.tap', payload: { key: 'media_stop' } },
    { id: 'video-back', label: '−5 s', icon: 'SkipBack', action: 'input.shortcut', payload: { keys: ['shift', 'left'] } },
    { id: 'video-fwd', label: '+5 s', icon: 'SkipForward', action: 'input.shortcut', payload: { keys: ['shift', 'right'] } },
    { id: 'video-full', label: 'Fullscreen', icon: 'Maximize', action: 'input.key.tap', payload: { key: 'f' } },
    { id: 'video-sub', label: 'Subtitles', icon: 'Type', action: 'input.key.tap', payload: { key: 'c' } },
    { id: 'video-audio', label: 'Audio track', icon: 'Volume2', action: 'input.key.tap', payload: { key: 'l' } },
    { id: 'video-vol-up', label: 'Vol +', icon: 'Volume2', action: 'input.key.tap', payload: { key: 'volume_up' } },
    { id: 'video-vol-down', label: 'Vol −', icon: 'Volume1', action: 'input.key.tap', payload: { key: 'volume_down' } },
    { id: 'video-mute', label: 'Mute', icon: 'VolumeX', action: 'input.key.tap', payload: { key: 'volume_mute' } },
    { id: 'video-esc', label: 'Exit', icon: 'X', action: 'input.key.tap', payload: { key: 'escape' }, size: '2x1' },
  ],
};

// ─── Office / Presentation Remote ───────────────────────────────────────────

export const OFFICE_REMOTE: RemoteConfig = {
  id: 'office',
  name: 'Office',
  icon: 'Presentation',
  columns: 3,
  buttons: [
    { id: 'office-save', label: 'Save', icon: 'Star', action: 'input.shortcut', payload: { keys: ['ctrl', 's'] } },
    { id: 'office-undo', label: 'Undo', icon: 'ArrowLeft', action: 'input.shortcut', payload: { keys: ['ctrl', 'z'] } },
    { id: 'office-redo', label: 'Redo', icon: 'ArrowRight', action: 'input.shortcut', payload: { keys: ['ctrl', 'y'] } },
    { id: 'office-new', label: 'New', icon: 'Plus', action: 'input.shortcut', payload: { keys: ['ctrl', 'n'] } },
    { id: 'office-open', label: 'Open', icon: 'Folder', action: 'input.shortcut', payload: { keys: ['ctrl', 'o'] } },
    { id: 'office-print', label: 'Print', icon: 'FileText', action: 'input.shortcut', payload: { keys: ['ctrl', 'p'] } },
    { id: 'office-find', label: 'Find', icon: 'Globe', action: 'input.shortcut', payload: { keys: ['ctrl', 'f'] } },
    { id: 'office-select', label: 'Select all', icon: 'TextCursorInput', action: 'input.shortcut', payload: { keys: ['ctrl', 'a'] } },
    { id: 'office-slide', label: 'Start show', icon: 'Play', action: 'input.key.tap', payload: { key: 'f5' }, size: '2x1' },
    { id: 'office-blank', label: 'Black', icon: 'MonitorX', action: 'input.key.tap', payload: { key: 'b' } },
    { id: 'office-white', label: 'White', icon: 'Monitor', action: 'input.key.tap', payload: { key: 'w' } },
    { id: 'office-exit', label: 'End show', icon: 'Square', action: 'input.key.tap', payload: { key: 'escape' }, size: '2x1' },
  ],
};

// ─── Desktop / Window Remote ────────────────────────────────────────────────

export const DESKTOP_REMOTE: RemoteConfig = {
  id: 'desktop',
  name: 'Desktop',
  icon: 'Monitor',
  columns: 3,
  buttons: [
    { id: 'desktop-switch', label: 'Alt + Tab', icon: 'AppWindow', action: 'input.shortcut', payload: { keys: ['alt', 'tab'] } },
    { id: 'desktop-tasks', label: 'Task view', icon: 'LayoutGrid', action: 'input.shortcut', payload: { keys: ['lwin', 'tab'] } },
    { id: 'desktop-show', label: 'Show desktop', icon: 'Monitor', action: 'input.shortcut', payload: { keys: ['lwin', 'd'] } },
    { id: 'desktop-files', label: 'File explorer', icon: 'Folder', action: 'input.shortcut', payload: { keys: ['lwin', 'e'] } },
    { id: 'desktop-settings', label: 'Settings', icon: 'Settings', action: 'input.shortcut', payload: { keys: ['lwin', 'i'] } },
    { id: 'desktop-terminal', label: 'Terminal', icon: 'Terminal', action: 'input.shortcut', payload: { keys: ['lwin', 'x'] } },
    { id: 'desktop-snap-left', label: 'Snap left', icon: 'ArrowLeft', action: 'input.shortcut', payload: { keys: ['lwin', 'left'] } },
    { id: 'desktop-snap-right', label: 'Snap right', icon: 'ArrowRight', action: 'input.shortcut', payload: { keys: ['lwin', 'right'] } },
    { id: 'desktop-max', label: 'Maximize', icon: 'Maximize', action: 'input.shortcut', payload: { keys: ['lwin', 'up'] } },
    { id: 'desktop-close', label: 'Close window', icon: 'X', action: 'input.shortcut', payload: { keys: ['alt', 'f4'] }, color: '#3a1f22' },
    { id: 'desktop-lock', label: 'Lock PC', icon: 'Lock', action: 'input.shortcut', payload: { keys: ['lwin', 'l'] } },
    { id: 'desktop-shot', label: 'Screenshot', icon: 'Camera', action: 'input.key.tap', payload: { key: 'printscreen' } },
  ],
};

// ─── All built-in remotes ────────────────────────────────────────────────────

export const BUILTIN_REMOTES: RemoteConfig[] = [
  MEDIA_REMOTE,
  BROWSER_REMOTE,
  VIDEO_REMOTE,
  PRESENTATION_REMOTE,
  OFFICE_REMOTE,
  DESKTOP_REMOTE,
  SYSTEM_REMOTE,
];
