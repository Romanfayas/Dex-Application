"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useState } from "react";
import { Skeleton, chainMeta } from "@/components/ui";
import { GoogleSignIn } from "@/components/GoogleSignIn";
import { useAdminSession, useAuthConfig } from "@/hooks/useAdminSession";
import { useMounted } from "@/hooks/useMounted";
import { APP_NAME, NETWORK, USER_APP_URL, net } from "@/lib/config";
import { ChainSelect } from "@/components/ChainSelect";
import { useChainId } from "@/hooks/useChain";
import { cn } from "@/lib/format";

function NavIcon({ id, active }: { id: string; active: boolean }) {
  const cls = cn("size-4 shrink-0 transition", active ? "text-gold" : "text-faint group-hover:text-muted");
  switch (id) {
    case "overview":
      return <svg viewBox="0 0 20 20" className={cls} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><rect x="3" y="3" width="6" height="6" rx="1.5" /><rect x="11" y="3" width="6" height="6" rx="1.5" /><rect x="3" y="11" width="6" height="6" rx="1.5" /><rect x="11" y="11" width="6" height="6" rx="1.5" /></svg>;
    case "chains":
      return <svg viewBox="0 0 20 20" className={cls} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><circle cx="6" cy="6" r="2.5" /><circle cx="14" cy="6" r="2.5" /><circle cx="10" cy="14.5" r="2.5" /><path d="M8.5 6h3M7.2 8.2l1.7 4M12.8 8.2l-1.7 4" strokeLinecap="round" /></svg>;
    case "revenue":
      return <svg viewBox="0 0 20 20" className={cls} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M10 2.5v15M13.5 6c0-1.4-1.6-2.2-3.5-2.2S6.5 4.6 6.5 6s1.2 2 3.5 2.4 3.5 1 3.5 2.6-1.6 2.5-3.5 2.5-3.5-.8-3.5-2.3" strokeLinecap="round" /></svg>;
    case "farms":
      return <svg viewBox="0 0 20 20" className={cls} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M10 3c2.5 2 3.5 4.5 3.5 7 0 2.5-1.5 5-3.5 7-2-2-3.5-4.5-3.5-7 0-2.5 1-5 3.5-7Z" /><path d="M3 10.5c2.2 0 4.5 1.2 7 3.5 2.5-2.3 4.8-3.5 7-3.5" strokeLinecap="round" /></svg>;
    case "orders":
      return <svg viewBox="0 0 20 20" className={cls} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M4 7h11.5m0 0-3-3m3 3-3 3M16 13H4.5m0 0 3-3m-3 3 3 3" strokeLinecap="round" strokeLinejoin="round" /></svg>;
    case "tokens":
      return <svg viewBox="0 0 20 20" className={cls} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><circle cx="10" cy="10" r="6.5" /><circle cx="10" cy="10" r="2.75" /></svg>;
    default:
      return <svg viewBox="0 0 20 20" className={cls} fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden><path d="M4 5.5h12M4 10h12M4 14.5h8" strokeLinecap="round" /></svg>;
  }
}

const NAV = [
  { href: "/", id: "overview", label: "Overview" },
  { href: "/chains", id: "chains", label: "All chains" },
  { href: "/revenue", id: "revenue", label: "Revenue & profit" },
  { href: "/farms", id: "farms", label: "Farms" },
  { href: "/orders", id: "orders", label: "Orders & plans" },
  { href: "/tokens", id: "tokens", label: "Tokens" },
  { href: "/audit", id: "audit", label: "Audit log" },
];

interface Ctx { token: string; email: string; expire: () => void }
const AdminCtx = createContext<Ctx | null>(null);
/** The signed-in admin session. Only available to pages rendered inside the gate. */
export const useAdmin = () => { const c = useContext(AdminCtx); if (!c) throw new Error("useAdmin outside the admin gate"); return c; };

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5" aria-label="Admin home">
      <span className="grid size-9 place-items-center rounded-xl border border-brand/35 bg-gradient-to-br from-brand/25 via-card to-up/10 shadow-[0_6px_20px_-8px_rgba(232,201,155,0.4)]">
        <svg viewBox="0 0 24 24" className="size-4.5 text-gold" fill="currentColor" aria-hidden>
          <path d="M12 2.2 14.9 9.1 21.8 12l-6.9 2.9L12 21.8l-2.9-6.9L2.2 12l6.9-2.9L12 2.2Z" />
        </svg>
      </span>
      <span className="leading-tight"><span className="block text-base font-bold tracking-tight text-white">{APP_NAME}</span><span className="block text-[10px] font-semibold uppercase tracking-widest text-muted">Operator console</span></span>
    </Link>
  );
}

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen place-items-center px-4" data-testid="admin-page">
      <div className="w-full max-w-md space-y-6">
        <div className="flex justify-center"><Brand /></div>
        <div className="card">{children}</div>
        <p className="text-center text-xs text-muted">Operators only. Customers use the <a className="text-brand hover:underline" href={USER_APP_URL}>exchange</a>.</p>
      </div>
    </div>
  );
}

function PasswordForm({ onSubmit, busy }: { onSubmit: (email: string, password: string) => void; busy: boolean }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  return (
    <form className="space-y-3 text-left" onSubmit={(e) => { e.preventDefault(); onSubmit(email, password); }} data-testid="admin-login-form">
      <label className="block space-y-1.5 text-sm"><span className="text-muted">E-mail</span>
        <input className="input" type="email" autoComplete="username" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} data-testid="admin-email" />
      </label>
      <label className="block space-y-1.5 text-sm"><span className="text-muted">Password</span>
        <input className="input" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} data-testid="admin-password" />
      </label>
      <button className="btn-primary w-full" type="submit" disabled={busy || !email || !password} data-testid="admin-login-btn">{busy ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}

/** Everything in the console sits behind a sign-in (e-mail + password, or Google). A wallet is only needed later, for on-chain actions. */
export function Shell({ children }: { children: React.ReactNode }) {
  const mounted = useMounted();
  useChainId();                       // re-render the shell (badge, links) when the operator switches chain
  const path = usePathname();
  const auth = useAuthConfig();
  const { session, loaded, signInGoogle, signInPassword, signOut, expire, busy, error } = useAdminSession();

  if (!mounted || !loaded) return <div className="p-8"><Skeleton className="h-64" /></div>;

  if (!session) return (
    <Centered>
      <div className="space-y-5 p-6 text-center" data-testid="admin-signin">
        <p className="text-lg font-semibold">Admin sign in</p>
        {auth.password && <PasswordForm onSubmit={signInPassword} busy={busy} />}
        {auth.password && auth.googleClientId && <p className="text-xs uppercase tracking-wide text-muted">or</p>}
        {auth.googleClientId && <GoogleSignIn clientId={auth.googleClientId} onCredential={signInGoogle} />}
        {auth.ready && !auth.password && !auth.googleClientId && <p className="text-sm text-warn" data-testid="admin-signin-unconfigured">No sign-in method is configured on the server (set ADMIN_USERS or GOOGLE_CLIENT_ID).</p>}
        {auth.failed && <p className="text-sm text-down">Cannot reach the API.</p>}
        {error && <p className="rounded-xl border border-down/30 bg-down/10 px-3 py-2 text-sm text-down" data-testid="admin-signin-error">{error}</p>}
      </div>
    </Centered>
  );

  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  const cm = chainMeta(NETWORK);
  return (
    <AdminCtx.Provider value={{ token: session.token, email: session.email, expire }}>
      <div className="min-h-screen lg:grid lg:grid-cols-[248px_1fr]" data-testid="admin-page" data-admin={session.email}>
        <aside className="border-b border-line bg-surface/65 backdrop-blur-md lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between gap-3 px-4 py-4 lg:block lg:space-y-5 lg:px-5 lg:py-6">
            <Brand />
            <span
              className="hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider lg:inline-flex"
              style={{ borderColor: `${cm.color}45`, background: cm.badgeBg, color: cm.color }}
            >
              <span className="size-1.5 rounded-full" style={{ background: cm.color }} />
              {net.shortName}
            </span>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-1 lg:flex-col lg:space-y-0.5 lg:px-3" aria-label="Admin sections" data-testid="admin-nav">
            {NAV.map((n) => {
              const isCurrent = active(n.href);
              return (
                <Link
                  key={n.id}
                  href={n.href}
                  data-testid={`admin-nav-${n.id}`}
                  aria-current={isCurrent ? "page" : undefined}
                  className={cn(
                    "group flex items-center gap-3 whitespace-nowrap rounded-xl border px-3.5 py-2.5 text-sm font-medium transition",
                    isCurrent
                      ? "border-line-2 bg-white/[0.075] text-ink shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                      : "border-transparent text-muted hover:bg-white/[0.04] hover:text-ink"
                  )}
                >
                  <NavIcon id={n.id} active={isCurrent} />
                  <span>{n.label}</span>
                  {isCurrent && <span className="ml-auto hidden size-1.5 rounded-full bg-gold lg:block" />}
                </Link>
              );
            })}
          </nav>
          <div className="hidden border-t border-line px-5 py-4 text-xs text-muted lg:block">
            <a href={USER_APP_URL} className="inline-flex items-center gap-1.5 transition hover:text-ink" data-testid="admin-user-app-link">
              <span>←</span> Open the exchange
            </a>
          </div>
        </aside>

        <div className="min-w-0">
          <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-line bg-bg/80 px-4 py-3 backdrop-blur-md sm:px-8">
            <p className="text-sm text-muted">Signed in as <span className="font-medium text-ink" data-testid="admin-who">{session.email}</span> · actions are recorded in the audit log</p>
            <div className="flex flex-wrap items-center gap-2.5">
              <ChainSelect token={session.token} />
              <span data-testid="admin-wallet-slot"><ConnectButton label="Connect wallet" chainStatus="icon" showBalance={false} accountStatus={{ smallScreen: "avatar", largeScreen: "address" }} /></span>
              <button className="btn-secondary !py-1.5 text-xs sm:!py-2 sm:text-sm" onClick={signOut} data-testid="admin-signout">Sign out</button>
            </div>
          </header>
          <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-6 sm:px-8 sm:pt-8">{children}</main>
        </div>
      </div>
    </AdminCtx.Provider>
  );
}
