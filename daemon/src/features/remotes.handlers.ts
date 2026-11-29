import { registerHandler, send } from '../protocol/router.js';
import { makeMessage } from '../types/protocol.js';
import { executeRemoteAction, listRegisteredActions } from '../server/plugins.js';
import { config, CustomRemoteConfig, CustomRemoteButton } from '../config/index.js';
import { broadcastToAuthenticated } from '../security/auth.js';

function sanitizeButton(raw: any, index: number): CustomRemoteButton | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.label !== 'string' || typeof raw.action !== 'string') return null;
  if (!raw.action || raw.action.length > 64) return null;
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 64) : `btn-${index}-${Date.now()}`,
    label: raw.label.slice(0, 80),
    action: raw.action,
    payload: raw.payload && typeof raw.payload === 'object' ? raw.payload : {},
    size: ['1x1', '2x1', '1x2', '2x2'].includes(raw.size) ? raw.size : '1x1',
    color: typeof raw.color === 'string' ? raw.color.slice(0, 16) : undefined,
    icon: typeof raw.icon === 'string' ? raw.icon.slice(0, 40) : undefined,
  };
}

function sanitizeRemote(raw: any): CustomRemoteConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.name !== 'string' || !raw.name.trim()) return null;
  const buttons = Array.isArray(raw.buttons)
    ? raw.buttons.slice(0, 100).map(sanitizeButton).filter(Boolean) as CustomRemoteButton[]
    : [];
  // Empty layouts are valid: the creation flow saves metadata first and then
  // opens the canvas where the user adds buttons.
  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id.slice(0, 80) : `remote-${Date.now()}`,
    name: raw.name.trim().slice(0, 80),
    icon: typeof raw.icon === 'string' ? raw.icon.slice(0, 40) : 'LayoutGrid',
    columns: Math.max(2, Math.min(4, Number(raw.columns) || 3)),
    enabled: raw.enabled !== false,
    buttons,
    createdAt: Number(raw.createdAt) || Date.now(),
    updatedAt: Date.now(),
  };
}

function broadcastRemotes(): void {
  broadcastToAuthenticated(makeMessage('remote.config.pull.response', {
    remotes: config.listCustomRemotes(),
    at: Date.now(),
  }));
}

export function registerRemoteHandlers(): void {
  registerHandler('remote.action', async (ctx, msg) => {
    const { remoteId, actionId, value } = msg.payload || {};
    if (typeof actionId !== 'string' || !actionId) return;
    await executeRemoteAction(
      typeof remoteId === 'string' ? remoteId : 'unknown',
      actionId,
      typeof value === 'string' || typeof value === 'number' ? value : undefined,
      ctx,
    );
  });

  registerHandler('remote.config.pull', (ctx, msg) => {
    send(ctx, makeMessage('remote.config.pull.response', {
      remotes: config.listCustomRemotes(),
      at: Date.now(),
    }, msg.seq));
  }, { skipRateLimit: true });

  registerHandler('remote.config.push', (ctx, msg) => {
    const remote = sanitizeRemote(msg.payload);
    if (!remote) {
      send(ctx, makeMessage('remote.config.push.response', {
        ok: false,
        error: 'Invalid remote configuration',
      }, msg.seq));
      return;
    }

    const existing = config.getCustomRemote(remote.id);
    if (existing) {
      config.updateCustomRemote(remote.id, {
        ...remote,
        createdAt: existing.createdAt,
      });
    } else {
      config.addCustomRemote(remote);
    }

    send(ctx, makeMessage('remote.config.push.response', { ok: true, remote }, msg.seq));
    broadcastRemotes();
  });

  registerHandler('remote.config.delete', (ctx, msg) => {
    const id = msg.payload?.id;
    if (typeof id === 'string' && id) config.removeCustomRemote(id);
    send(ctx, makeMessage('remote.config.delete.response', { ok: true }, msg.seq));
    broadcastRemotes();
  });

  registerHandler('remote.config.export', (ctx, msg) => {
    send(ctx, makeMessage('remote.config.export.response', {
      remotes: config.listCustomRemotes(),
      exportedAt: Date.now(),
      version: config.get('daemonVersion'),
    }, msg.seq));
  }, { skipRateLimit: true });

  registerHandler('remote.config.import', (ctx, msg) => {
    const incoming = msg.payload?.remotes;
    if (!Array.isArray(incoming)) {
      send(ctx, makeMessage('remote.config.import.response', { ok: false, error: 'Expected remotes[]' }, msg.seq));
      return;
    }
    let imported = 0;
    for (const raw of incoming.slice(0, 100)) {
      const remote = sanitizeRemote(raw);
      if (!remote) continue;
      if (config.getCustomRemote(remote.id)) {
        config.updateCustomRemote(remote.id, remote);
      } else {
        config.addCustomRemote(remote);
      }
      imported++;
    }
    send(ctx, makeMessage('remote.config.import.response', { ok: true, imported }, msg.seq));
    broadcastRemotes();
  }, { skipRateLimit: true });

  registerHandler('remote.actions.list', (ctx, msg) => {
    send(ctx, makeMessage('remote.actions.list.response', {
      actions: listRegisteredActions(),
    }, msg.seq));
  }, { skipRateLimit: true });
}
