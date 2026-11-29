/**
 * Connection Store — runtime-only connection state.
 * No persistence. Tracks live socket status, latency and reconnect state.
 */

import { create } from 'zustand';
import type { ServerHello } from '../network/protocol';

export type ConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'authenticating'
  | 'connected'
  | 'reconnecting'
  | 'error';

interface ConnectionStoreState {
  status: ConnectionStatus;
  errorMessage: string | null;
  errorCode: string | null;
  reconnectAttempt: number;
  maxReconnectAttempts: number;
  latencyMs: number | null;
  serverHello: ServerHello | null;
  connectedAt: number | null;
  manualDisconnect: boolean;
  reconnectExhausted: boolean;
  lastPongAt: number | null;

  setStatus: (status: ConnectionStatus) => void;
  setError: (message: string, code?: string) => void;
  clearError: () => void;
  incrementReconnect: () => number;
  resetReconnect: () => void;
  canReconnect: () => boolean;
  setLatency: (ms: number | null) => void;
  setServerHello: (hello: ServerHello) => void;
  setManualDisconnect: (manual: boolean) => void;
  markPong: () => void;
  reset: () => void;
}

export const useConnectionStore = create<ConnectionStoreState>((set, get) => ({
  status: 'disconnected',
  errorMessage: null,
  errorCode: null,
  reconnectAttempt: 0,
  maxReconnectAttempts: 8,
  latencyMs: null,
  serverHello: null,
  connectedAt: null,
  manualDisconnect: false,
  reconnectExhausted: false,
  lastPongAt: null,

  setStatus: (status: ConnectionStatus) => {
    set({
      status,
      errorMessage: status === 'error' ? get().errorMessage : null,
      errorCode: status === 'error' ? get().errorCode : null,
      manualDisconnect: status === 'disconnected' ? get().manualDisconnect : get().manualDisconnect,
      connectedAt: status === 'connected' ? (get().connectedAt || Date.now()) : get().connectedAt,
      reconnectExhausted: status === 'connected' ? false : get().reconnectExhausted,
    });
  },

  setError: (message: string, code?: string) => {
    set({ status: 'error', errorMessage: message, errorCode: code || null });
  },

  clearError: () => {
    set({ errorMessage: null, errorCode: null });
  },

  incrementReconnect: () => {
    const next = get().reconnectAttempt + 1;
    set({ reconnectAttempt: next });
    return next;
  },

  resetReconnect: () => {
    set({ reconnectAttempt: 0, reconnectExhausted: false });
  },

  canReconnect: () => {
    const { reconnectAttempt, maxReconnectAttempts } = get();
    return reconnectAttempt < maxReconnectAttempts;
  },

  setLatency: (ms: number | null) => {
    set({ latencyMs: ms });
  },

  setServerHello: (hello: ServerHello) => {
    set({ serverHello: hello });
  },

  setManualDisconnect: (manual: boolean) => {
    set({ manualDisconnect: manual });
  },

  markPong: () => {
    set({ lastPongAt: Date.now() });
  },

  reset: () => {
    set({
      status: 'disconnected',
      errorMessage: null,
      errorCode: null,
      reconnectAttempt: 0,
      reconnectExhausted: false,
      latencyMs: null,
      connectedAt: null,
      manualDisconnect: true,
      lastPongAt: null,
      serverHello: null,
    });
  },
}));
