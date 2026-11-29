'use client';

import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createBackendSession, type BackendSession } from './backend-session';
import { registerPayIdentity } from './pay/client';

const AuthContext = createContext<{ controller: BackendSession; ready: boolean; error: string } | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }): JSX.Element {
  const [controller] = useState(() => createBackendSession());
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const router = useRouter();
  const started = useRef(false);
  useEffect(() => controller.retain(), [controller]);
  useEffect(() => {
    const sync = () => registerPayIdentity(controller.getSnapshot().user, () => controller.getAccessToken());
    sync();
    return controller.subscribe(sync);
  }, [controller]);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const path = window.location.pathname.replace(/\/$/, '');
    const callback = path === '/auth/callback' || path === '/reset-password';
    const hash = window.location.hash;
    const recoveryHash = new URLSearchParams(hash.replace(/^#/, '')).get('type') === 'recovery';
    const recovery = path === '/reset-password' || recoveryHash;
    const task = recoveryHash
      ? controller.acceptCallback(hash, 'recovery')
      : controller.restoreSession(recovery);
    // 本机 Supabase 没起时，auth-js 会对 refresh 重试七八次；别让本地工作台跟着白屏。
    if (!callback && !recovery) window.setTimeout(() => setReady(true), 1500);
    void task
      .then(() => { if (recoveryHash && path !== '/reset-password' && path !== '/auth/callback' && controller.getSnapshot().recoveryReady) router.replace('/reset-password'); })
      .catch(err => setError(err instanceof Error ? err.message : '登录验证失败，请重试。'))
      .finally(() => {
        if (callback) window.history.replaceState(null, '', window.location.pathname);
        else if (recoveryHash) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
        setReady(true);
      });
  }, [controller, router]);
  return <AuthContext.Provider value={{ controller, ready, error }}>{children}</AuthContext.Provider>;
}

export function useAuth() { return useContext(AuthContext); }

export function safeReturnPath(value: string | null): string {
  if (!value?.startsWith('/') || value.startsWith('//') || value.includes('\\')) return '/';
  const url = new URL(value, 'https://scendance.invalid');
  if (url.origin !== 'https://scendance.invalid' || url.pathname.startsWith('/auth') || url.pathname.startsWith('/reset-password')) return '/';
  return `${url.pathname}${url.search}${url.hash}`;
}

export function useEmailCooldown() {
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (remaining <= 0) return;
    const timer = setTimeout(() => setRemaining(value => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [remaining]);
  return { remaining, start: () => setRemaining(60) };
}
