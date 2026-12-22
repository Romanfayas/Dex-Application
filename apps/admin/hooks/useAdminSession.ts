"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { adminReq, loadSession, saveSession, type AdminSession } from "@/lib/admin";
import { API_URL } from "@/lib/config";
import { friendlyError } from "@/lib/format";

function useApiConfig() {
  return useQuery({ queryKey: ["config"], queryFn: () => fetch(`${API_URL}/v1/config`).then((r) => r.json()), staleTime: 60_000, retry: 0 });
}

/** Contract addresses and chain id, straight from the API (this app bundles no deployment file). */
export function useChainConfig() {
  const q = useApiConfig();
  return { contracts: (q.data?.contracts ?? {}) as Record<string, `0x${string}`>, ready: !!q.data };
}

/** How admins may sign in: e-mail + password and/or a Google OAuth client. */
export function useAuthConfig() {
  const q = useApiConfig();
  const a = q.data?.adminAuth as { password: boolean; googleClientId: string | null } | undefined;
  return { password: !!a?.password, googleClientId: a?.googleClientId ?? null, ready: !!q.data, failed: q.isError };
}

/** Sign in with e-mail + password or a Google account. The session lives in sessionStorage and ends with the tab. */
export function useAdminSession() {
  const [session, setSession] = useState<AdminSession | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => { setSession(loadSession()); setLoaded(true); }, []);

  const start = useCallback(async (path: string, body: object) => {
    setBusy(true); setError(null);
    try {
      const s = await adminReq<AdminSession>(path, null, { method: "POST", body });
      saveSession(s); setSession(s);
      return true;
    } catch (e) { setError(friendlyError(e)); return false; }
    finally { setBusy(false); }
  }, []);

  const signInGoogle = useCallback((credential: string) => start("/v1/admin/login/google", { credential }), [start]);
  const signInPassword = useCallback((email: string, password: string) => start("/v1/admin/login/password", { email, password }), [start]);
  const signOut = useCallback(() => { saveSession(null); setSession(null); setError(null); }, []);
  /** Call when the API answers 401 so the UI returns to the sign-in screen. */
  const expire = signOut;
  return { session, loaded, signInGoogle, signInPassword, signOut, expire, busy, error };
}
