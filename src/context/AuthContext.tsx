import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { api, setApiToken } from '../services/api';

export type UserRole = 'admin' | 'faculty' | 'student';
export type DataMode = 'demo' | 'college';

export interface AuthUser {
  id: number;
  email: string;
  role: UserRole;
  name: string;
  account_status?: string;
  is_activated?: boolean;
  must_change_password?: boolean;
  created_at?: string | null;
  profile?: Record<string, unknown> | null;
}

interface AuthContextValue {
  user: AuthUser | null;
  token: string | null;
  dataMode: DataMode;
  modeVersion: number;
  syncVersion: number;
  notificationVersion: number;
  triggerSyncRefresh: () => void;
  refreshDataMode: () => Promise<void>;
  setDataModeLocal: (mode: DataMode) => void;
  updateSession: (nextToken: string, nextUser: AuthUser) => void;
  login: (email: string, password: string, role?: UserRole) => Promise<AuthUser>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const ACADEMIC_SYNC_CATEGORIES = new Set([
  'assessment_update',
  'marks_correction',
  'revaluation',
  'academic_update',
  'marks_approval',
  'resource_added',
  'announcement',
]);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [dataMode, setDataMode] = useState<DataMode>('demo');
  const [modeVersion, setModeVersion] = useState(0);
  const [syncVersion, setSyncVersion] = useState(0);
  const [notificationVersion, setNotificationVersion] = useState(0);
  const lastFocusSyncRef = useRef(0);

  const triggerSyncRefresh = useCallback(() => {
    setSyncVersion((v) => v + 1);
    setNotificationVersion((v) => v + 1);
  }, []);

  const refreshDataMode = useCallback(async () => {
    try {
      const res = await api.get<{ mode: DataMode }>('/system/mode');
      if (res.data?.mode === 'demo' || res.data?.mode === 'college') {
        setDataMode(res.data.mode);
      }
      setModeVersion((v) => v + 1);
    } catch {
      // Ignore transient network check errors
    }
  }, []);

  const setDataModeLocal = useCallback((mode: DataMode) => {
    setDataMode(mode);
    setModeVersion((v) => v + 1);
    setSyncVersion((v) => v + 1);
    setNotificationVersion((v) => v + 1);
  }, []);

  const updateSession = useCallback((nextToken: string, nextUser: AuthUser) => {
    setApiToken(nextToken);
    setToken(nextToken);
    setUser(nextUser);
  }, []);

  useEffect(() => {
    void refreshDataMode();
  }, [refreshDataMode]);

  // Authenticated SSE stream for instant cross-dashboard synchronization
  useEffect(() => {
    if (!token) return;
    let disposed = false;
    let reconnectTimer: number | null = null;
    let activeController: AbortController | null = null;

    const handleFrame = (rawFrame: string) => {
      if (!rawFrame.trim()) return;
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of rawFrame.split(/\r?\n/)) {
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) return;

      let parsed: Record<string, unknown> | null = null;
      try {
        parsed = JSON.parse(dataLines.join('\n')) as Record<string, unknown>;
      } catch {
        parsed = null;
      }

      if (eventName === 'notification_created') {
        setNotificationVersion((v) => v + 1);
        const category = String(parsed?.category || '');
        if (ACADEMIC_SYNC_CATEGORIES.has(category)) {
          setSyncVersion((v) => v + 1);
        }
      } else if (eventName === 'academic_updated') {
        setSyncVersion((v) => v + 1);
        const action = String(parsed?.action || '');
        if (action === 'data_mode_switched') {
          void refreshDataMode();
        }
      }
    };

    const connect = async (attempt = 0) => {
      if (disposed) return;
      activeController = new AbortController();
      try {
        const res = await fetch('/api/events/stream', {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'text/event-stream',
          },
          cache: 'no-store',
          signal: activeController.signal,
        });

        if (!res.ok || !res.body) {
          throw new Error(`SSE status ${res.status}`);
        }

        attempt = 0;
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';

        while (!disposed) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let boundary = buffer.indexOf('\n\n');
          while (boundary !== -1) {
            const frame = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            handleFrame(frame);
            boundary = buffer.indexOf('\n\n');
          }
        }
      } catch {
        // Reconnect cleanly unless aborted on unmount/logout
      }

      if (!disposed) {
        const delayMs = Math.min(8000, 1500 + attempt * 1000);
        reconnectTimer = window.setTimeout(() => {
          void connect(attempt + 1);
        }, delayMs);
      }
    };

    void connect();

    return () => {
      disposed = true;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      activeController?.abort();
    };
  }, [token, refreshDataMode]);

  // Resilient window focus / tab visibility refetch fallback
  useEffect(() => {
    if (!token) return;
    const maybeSyncOnResume = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastFocusSyncRef.current < 1500) return;
      lastFocusSyncRef.current = now;
      triggerSyncRefresh();
    };
    window.addEventListener('focus', maybeSyncOnResume);
    document.addEventListener('visibilitychange', maybeSyncOnResume);
    return () => {
      window.removeEventListener('focus', maybeSyncOnResume);
      document.removeEventListener('visibilitychange', maybeSyncOnResume);
    };
  }, [token, triggerSyncRefresh]);

  const login = useCallback(async (email: string, password: string, role?: UserRole) => {
    const res = await api.post<{ token: string; user: AuthUser }>('/auth/login', {
      email,
      password,
      role,
    });
    setApiToken(res.data.token);
    setToken(res.data.token);
    setUser(res.data.user);
    void refreshDataMode();
    return res.data.user;
  }, [refreshDataMode]);

  const logout = useCallback(async () => {
    try {
      if (token) {
        await api.post('/auth/logout');
      }
    } catch {
      // Ignore network errors on logout
    } finally {
      setApiToken(null);
      setToken(null);
      setUser(null);
    }
  }, [token]);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        dataMode,
        modeVersion,
        syncVersion,
        notificationVersion,
        triggerSyncRefresh,
        refreshDataMode,
        setDataModeLocal,
        updateSession,
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
