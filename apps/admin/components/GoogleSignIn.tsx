"use client";

import { useEffect, useRef, useState } from "react";

declare global {
  interface Window {
    google?: { accounts: { id: {
      initialize: (o: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: string }) => void;
      renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
    } } };
  }
}

const SRC = "https://accounts.google.com/gsi/client";

/** Google's own "Sign in with Google" button. It hands back an ID token that the API verifies. */
export function GoogleSignIn({ clientId, onCredential }: { clientId: string; onCredential: (credential: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const cb = useRef(onCredential);
  cb.current = onCredential;

  useEffect(() => {
    let dead = false;
    const draw = () => {
      if (dead || !box.current || !window.google) return;
      window.google.accounts.id.initialize({ client_id: clientId, callback: (r) => cb.current(r.credential) });
      window.google.accounts.id.renderButton(box.current, { theme: "filled_black", size: "large", shape: "pill", text: "signin_with", width: 280 });
    };
    if (window.google) { draw(); return () => { dead = true; }; }
    const s = document.querySelector<HTMLScriptElement>(`script[src="${SRC}"]`) ?? Object.assign(document.createElement("script"), { src: SRC, async: true });
    s.addEventListener("load", draw);
    s.addEventListener("error", () => setFailed(true));
    if (!s.isConnected) document.head.appendChild(s);
    return () => { dead = true; s.removeEventListener("load", draw); };
  }, [clientId]);

  return failed
    ? <p className="text-sm text-down">Could not load Google sign-in. Check your connection or ad-blocker.</p>
    : <div ref={box} className="flex min-h-11 justify-center" data-testid="google-signin" />;
}
