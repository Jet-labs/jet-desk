/**
 * ConnectivityContext — mDNS discovery, pairing and live session state.
 * Thin React facade over the ConnectionManager singleton.
 */

import React, { createContext, useContext, useEffect, useRef, useState, useCallback } from 'react';
import Zeroconf from 'react-native-zeroconf';
import { connectionManager } from '../network/ConnectionManager';
import { useConnectionStore, ConnectionStatus } from '../store/connectionStore';
import { useDeviceStore } from '../store/deviceStore';
import { MSG, ScreenFrameMeta, ServerHello } from '../network/protocol';

// ─── Context value ──────────────────────────────────────────────────────────

interface ConnectivityContextValue {
  // mDNS
  discoveredDevices: any[];
  isScanning: boolean;
  scanError: string | null;
  retryScan: () => void;

  // Connection
  status: ConnectionStatus;
  errorMessage: string | null;
  errorCode: string | null;
  latencyMs: number | null;
  serverHello: ServerHello | null;
  challengeFingerprint: string | null;
  challengeHostname: string | null;
  challengeReady: boolean;
  connect: (deviceId?: string) => void;
  disconnect: () => void;
  cancelConnect: () => void;
  clearError: () => void;
  sendEvent: (type: string, payload: any) => boolean;

  // Pairing
  pair: (opts: { deviceId?: string; deviceName: string; pin: string; pairingId?: string }) => Promise<string>;

  // Screen
  currentFrame: string | null;
  screenMeta: ScreenFrameMeta | null;
  startScreenStream: (fps?: number, quality?: number, scale?: number, display?: number | string) => boolean;
  stopScreenStream: () => void;
  openProjectionSettings: () => void;

  // Clipboard
  clipboardContent: string | null;
  clipboardUpdatedAt: number | null;
  setRemoteClipboard: (text: string) => boolean;
  getRemoteClipboard: () => boolean;
}

const defaultValue: ConnectivityContextValue = {
  discoveredDevices: [],
  isScanning: false,
  scanError: null,
  retryScan: () => {},
  status: 'disconnected',
  errorMessage: null,
  errorCode: null,
  latencyMs: null,
  serverHello: null,
  challengeFingerprint: null,
  challengeHostname: null,
  challengeReady: false,
  connect: () => {},
  disconnect: () => {},
  cancelConnect: () => {},
  clearError: () => {},
  sendEvent: () => false,
  pair: async () => '',
  currentFrame: null,
  screenMeta: null,
  startScreenStream: () => false,
  stopScreenStream: () => {},
  openProjectionSettings: () => {},
  clipboardContent: null,
  clipboardUpdatedAt: null,
  setRemoteClipboard: () => false,
  getRemoteClipboard: () => false,
};

const ConnectivityContext = createContext<ConnectivityContextValue>(defaultValue);

// ─── Provider ───────────────────────────────────────────────────────────────

export const ConnectivityProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [discoveredDevices, setDiscoveredDevices] = useState<any[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [challengeReady, setChallengeReady] = useState(false);
  const [challengeFingerprint, setChallengeFingerprint] = useState<string | null>(null);
  const [challengeHostname, setChallengeHostname] = useState<string | null>(null);
  const [currentFrame, setCurrentFrame] = useState<string | null>(null);
  const [screenMeta, setScreenMeta] = useState<ScreenFrameMeta | null>(null);
  const [clipboardContent, setClipboardContent] = useState<string | null>(null);
  const [clipboardUpdatedAt, setClipboardUpdatedAt] = useState<number | null>(null);

  const zeroconfRef = useRef<Zeroconf | null>(null);
  const screenFramesSeen = useRef(0);

  const status = useConnectionStore(s => s.status);
  const errorMessage = useConnectionStore(s => s.errorMessage);
  const errorCode = useConnectionStore(s => s.errorCode);
  const latencyMs = useConnectionStore(s => s.latencyMs);
  const serverHello = useConnectionStore(s => s.serverHello);

  // ─── mDNS discovery ──────────────────────────────────────────────────────

  const startScan = useCallback(() => {
    try {
      setScanError(null);
      setDiscoveredDevices([]);
      const zeroconf = zeroconfRef.current || new Zeroconf();
      zeroconfRef.current = zeroconf;

      zeroconf.removeAllListeners?.();

      zeroconf.on('start', () => setIsScanning(true));
      zeroconf.on('stop', () => setIsScanning(false));
      zeroconf.on('error', (error: any) => {
        console.warn('[mDNS] Error:', error);
        setScanError(String(error?.message || error || 'Discovery failed'));
        setIsScanning(false);
      });

      zeroconf.on('resolved', (service: any) => {
        if (!service?.name?.startsWith('JetDesk-')) return;
        setDiscoveredDevices(current => {
          const index = current.findIndex(s => s.fullName === service.fullName);
          if (index < 0) return [...current, service];
          const next = current.slice();
          next[index] = service;
          return next;
        });

        const txt = service.txt || {};
        const fingerprint = txt.fingerprint || txt.fp;
        const newIp = txt.ip || service.addresses?.[0];
        if (!fingerprint || !newIp) return;

        const deviceStore = useDeviceStore.getState();
        const saved = deviceStore.findByFingerprint(fingerprint) ||
          deviceStore.devices.find(d => d.id === fingerprint);
        if (saved && saved.ip !== newIp) {
          console.log(`[mDNS] Updating IP for ${saved.hostname}: ${saved.ip} → ${newIp}`);
          deviceStore.updateDevice(saved.id, { ip: newIp, lastSeenIp: newIp });
        }
      });

      zeroconf.on('remove', (service: any) => {
        setDiscoveredDevices(current => current.filter(s => s.fullName !== service?.fullName));
      });

      zeroconf.scan('jetdesk', 'tcp', 'local.');
    } catch (error: any) {
      console.warn('[mDNS] Failed to initialize:', error);
      setScanError(error?.message || 'Discovery unavailable');
    }
  }, []);

  useEffect(() => {
    startScan();
    return () => {
      try {
        zeroconfRef.current?.stop();
        zeroconfRef.current?.removeDeviceListeners?.();
        zeroconfRef.current?.removeAllListeners?.();
      } catch { /* ignore */ }
    };
  }, [startScan]);

  // ─── Pairing challenge ────────────────────────────────────────────────────

  useEffect(() => {
    const unsub = connectionManager.on(MSG.PAIRING_CHALLENGE, (msg: any) => {
      setChallengeFingerprint(msg.payload?.certFingerprint || msg.payload?.fingerprint || null);
      setChallengeHostname(msg.payload?.server?.hostname || null);
      setChallengeReady(true);
    });
    return unsub;
  }, []);

  // ─── Screen stream ───────────────────────────────────────────────────────

  useEffect(() => {
    const unsubFrame = connectionManager.on(MSG.SCREEN_FRAME, (msg: any) => {
      const payload = msg.payload;
      if (!payload?.data) return;
      if (screenFramesSeen.current < 5) {
        screenFramesSeen.current++;
        console.log('[Ctx] screen.frame', payload.seq, payload.format, payload.data.length);
      }
      setCurrentFrame(`data:image/${payload.format === 'png' ? 'png' : 'jpeg'};base64,${payload.data}`);
      setScreenMeta(current => {
        if (
          current &&
          current.width === payload.width &&
          current.height === payload.height &&
          current.sourceWidth === payload.sourceWidth &&
          current.sourceHeight === payload.sourceHeight
        ) {
          return current;
        }
        return {
          width: payload.width,
          height: payload.height,
          sourceWidth: payload.sourceWidth,
          sourceHeight: payload.sourceHeight,
          format: payload.format === 'png' ? 'png' : 'jpeg',
          displayId: payload.displayId ?? null,
          seq: payload.seq ?? 0,
          ts: payload.ts ?? Date.now(),
          captureMs: payload.captureMs ?? 0,
        };
      });
    });

    const unsubStopped = connectionManager.on(MSG.SCREEN_STOPPED, () => {
      setCurrentFrame(null);
      setScreenMeta(null);
    });

    return () => {
      unsubFrame();
      unsubStopped();
    };
  }, []);

  // ─── Clipboard ────────────────────────────────────────────────────────────

  useEffect(() => {
    const apply = (text: unknown, ts?: number) => {
      if (typeof text !== 'string') return;
      setClipboardContent(text);
      setClipboardUpdatedAt(ts || Date.now());
    };

    const unsubData = connectionManager.on(MSG.CLIPBOARD_DATA, (msg: any) => {
      apply(msg.payload?.text, msg.payload?.ts);
    });
    const unsubChanged = connectionManager.on(MSG.CLIPBOARD_CHANGED, (msg: any) => {
      apply(msg.payload?.text, msg.payload?.ts);
    });

    return () => {
      unsubData();
      unsubChanged();
    };
  }, []);

  // Reset transient session state only on a real disconnect. Recoverable
  // errors (wrong PIN, token invalid) must keep the pairing challenge alive so
  // the user can retry without reconnecting.
  useEffect(() => {
    if (status !== 'disconnected') return;
    setChallengeReady(false);
    setChallengeFingerprint(null);
    setChallengeHostname(null);
    setCurrentFrame(null);
    setScreenMeta(null);
    setClipboardContent(null);
    setClipboardUpdatedAt(null);
  }, [status]);

  // ─── Actions ──────────────────────────────────────────────────────────────

  const connect = useCallback((deviceId?: string) => {
    setChallengeReady(false);
    setChallengeFingerprint(null);
    setChallengeHostname(null);
    connectionManager.connect(deviceId);
  }, []);

  const disconnect = useCallback(() => connectionManager.disconnect(), []);
  const cancelConnect = useCallback(() => connectionManager.cancelConnect(), []);

  const clearError = useCallback(() => {
    const store = useConnectionStore.getState();
    if (store.status === 'error') {
      // Tear down the socket as well; otherwise the next connect() sees a live
      // socket and silently skips the attempt.
      connectionManager.cancelConnect();
    } else {
      store.clearError();
    }
  }, []);

  const sendEvent = useCallback((type: string, payload: any) => connectionManager.send(type, payload), []);

  const pair = useCallback(async (opts: { deviceId?: string; deviceName: string; pin: string; pairingId?: string }) => {
    return connectionManager.pair(opts);
  }, []);

  const retryScan = useCallback(() => {
    try { zeroconfRef.current?.stop(); } catch { /* ignore */ }
    startScan();
  }, [startScan]);

  const startScreenStream = useCallback((fps = 12, quality = 60, scale = 0.5, display?: number | string) => {
    screenFramesSeen.current = 0;
    setCurrentFrame(null);
    setScreenMeta(null);
    return connectionManager.send(MSG.SCREEN_START, { fps, quality, scale, display });
  }, []);

  const stopScreenStream = useCallback(() => {
    connectionManager.send(MSG.SCREEN_STOP, {});
    setCurrentFrame(null);
    setScreenMeta(null);
  }, []);

  const openProjectionSettings = useCallback(() => {
    connectionManager.send('system.open_cast', {});
  }, []);

  const setRemoteClipboard = useCallback((text: string) => {
    return connectionManager.send(MSG.CLIPBOARD_SET, { text });
  }, []);

  const getRemoteClipboard = useCallback(() => {
    return connectionManager.send(MSG.CLIPBOARD_GET, {});
  }, []);

  const value: ConnectivityContextValue = {
    discoveredDevices,
    isScanning,
    scanError,
    retryScan,
    status,
    errorMessage,
    errorCode,
    latencyMs,
    serverHello,
    challengeFingerprint,
    challengeHostname,
    challengeReady,
    connect,
    disconnect,
    cancelConnect,
    clearError,
    sendEvent,
    pair,
    currentFrame,
    screenMeta,
    startScreenStream,
    stopScreenStream,
    openProjectionSettings,
    clipboardContent,
    clipboardUpdatedAt,
    setRemoteClipboard,
    getRemoteClipboard,
  };

  return <ConnectivityContext.Provider value={value}>{children}</ConnectivityContext.Provider>;
};

export const useConnectivity = () => useContext(ConnectivityContext);
