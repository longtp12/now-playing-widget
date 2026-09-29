import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Lock, LogOut } from 'lucide-react';
import { isLocalHostname } from '../lib/isLocalHostname';

type AuthState = 'checking' | 'locked' | 'authed' | 'unreachable';

const LOCAL = isLocalHostname(window.location.hostname);

const INPUT =
  'w-full rounded-lg border bg-[#111] px-3 py-2.5 text-center font-mono text-xl tracking-[0.5em] text-white outline-none placeholder:text-[#444] focus:border-white/30';

/**
 * Gates a control page behind a Google Authenticator code on the deployed site.
 * Local / LAN dev hosts skip the gate. Children mount only once authenticated,
 * so a locked page opens no Supabase subscriptions.
 */
export function RequireAuth({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<AuthState>(LOCAL ? 'authed' : 'checking');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const checkSession = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/session', { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const data = (await res.json()) as { authenticated: boolean };
      setState(data.authenticated ? 'authed' : 'locked');
    } catch {
      // Keep an already-unlocked page open through a transient network blip.
      setState((prev) => (prev === 'authed' ? prev : 'unreachable'));
    }
  }, []);

  useEffect(() => {
    if (LOCAL) return;
    void checkSession();
    // Re-check when the tab/PWA returns to the foreground so an expired cookie re-locks the page.
    const onVisible = () => {
      if (document.visibilityState === 'visible') void checkSession();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [checkSession]);

  async function submit(value: string) {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: value }),
      });
      if (res.ok) {
        setCode('');
        setState('authed');
        return;
      }
      if (res.status === 401) setError('Invalid code. Try again.');
      else if (res.status === 429) setError('Too many attempts. Try again later.');
      else setError('Sign-in is unavailable right now.');
    } catch {
      setError("Can't reach the server.");
    } finally {
      setSubmitting(false);
      setCode('');
      inputRef.current?.focus();
    }
  }

  async function signOut() {
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } finally {
      setState('locked');
    }
  }

  if (state === 'authed') {
    return (
      <>
        {!LOCAL && (
          <button
            type="button"
            onClick={signOut}
            aria-label="Sign out"
            title="Sign out"
            className="fixed right-2 bottom-2 z-50 flex size-8 cursor-pointer items-center justify-center rounded-full border border-[#2a2a2a] bg-[#161616]/90 text-[#888] hover:text-white"
          >
            <LogOut size={14} />
          </button>
        )}
        {children}
      </>
    );
  }

  if (state === 'checking') {
    return <div className="min-h-screen bg-[#111]" />;
  }

  if (state === 'unreachable') {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[#111] p-6 text-[13px] text-[#aaa]">
        <span>Can&apos;t reach the server.</span>
        <button
          type="button"
          onClick={() => {
            setState('checking');
            void checkSession();
          }}
          className="cursor-pointer rounded-md border border-white/[0.12] px-3 py-1.5 text-[#aaa] hover:text-white"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#111] p-6">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (code.length === 6 && !submitting) void submit(code);
        }}
        className="flex w-full max-w-[320px] flex-col gap-4 rounded-xl border border-[#2a2a2a] bg-[#161616] p-6"
      >
        <div className="flex items-center gap-2 text-[15px] font-semibold text-white">
          <Lock size={15} />
          Control panel locked
        </div>
        <p className="text-[13px] text-[#888]">Enter the 6-digit code from Google Authenticator.</p>
        <input
          ref={inputRef}
          autoFocus
          value={code}
          onChange={(e) => {
            const next = e.target.value.replace(/\D/g, '').slice(0, 6);
            setCode(next);
            if (next.length === 6 && !submitting) void submit(next);
          }}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          placeholder="000000"
          aria-label="Authenticator code"
          disabled={submitting}
          className={`${INPUT} ${error ? 'border-red-400/40' : 'border-[#2a2a2a]'}`}
        />
        {error && (
          <div role="alert" className="text-[12px] text-red-400">
            {error}
          </div>
        )}
        <button
          type="submit"
          disabled={code.length !== 6 || submitting}
          className="cursor-pointer rounded-lg border border-white/[0.12] bg-[#1e1e1e] py-2 text-[13px] text-white hover:bg-[#262626] disabled:cursor-default disabled:opacity-40"
        >
          {submitting ? 'Verifying…' : 'Unlock'}
        </button>
      </form>
    </div>
  );
}
