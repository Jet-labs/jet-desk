import { useCallback, useEffect, useState } from 'react';
import { useConnectionStore } from '../store/connectionStore';
import { connectionManager } from '../network/ConnectionManager';
import { MSG } from '../network/protocol';
import { CustomRemoteConfig, RemoteConfig } from '../constants/remotes';

function mapRemote(remote: CustomRemoteConfig): RemoteConfig {
  return {
    id: remote.id,
    name: remote.name,
    icon: remote.icon,
    columns: remote.columns,
    buttons: remote.buttons,
    enabled: remote.enabled,
  };
}

/**
 * Shared custom-remote subscription.
 * Previously the home screen, remotes hub and detail screen each opened their
 * own listener and raced to overwrite the same list.
 */
export function useCustomRemotes() {
  const [remotes, setRemotes] = useState<RemoteConfig[]>([]);
  const [loading, setLoading] = useState(false);
  const status = useConnectionStore(s => s.status);

  const refresh = useCallback(() => {
    if (useConnectionStore.getState().status !== 'connected') return;
    setLoading(true);
    connectionManager.send(MSG.REMOTE_CONFIG_PULL, {});
  }, []);

  useEffect(() => {
    const unsubscribe = connectionManager.on(MSG.REMOTE_CONFIG_PULL_RESPONSE, (msg: any) => {
      if (Array.isArray(msg.payload?.remotes)) {
        setRemotes((msg.payload.remotes as CustomRemoteConfig[]).map(mapRemote));
      }
      setLoading(false);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (status === 'connected') refresh();
    else if (status === 'disconnected' || status === 'error') setRemotes([]);
  }, [status, refresh]);

  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setLoading(false), 6000);
    return () => clearTimeout(timer);
  }, [loading]);

  return { remotes, loading, refresh };
}
