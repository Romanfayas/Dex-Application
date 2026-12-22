"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useState } from "react";
import { Skeleton } from "@/components/ui";
import { GoogleSignIn } from "@/components/GoogleSignIn";
import { useAdminSession, useAuthConfig } from "@/hooks/useAdminSession";
import { useMounted } from "@/hooks/useMounted";
import { APP_NAME, IS_LOCAL, USER_APP_URL } from "@/lib/config";
import { cn } from "@/lib/format";

const NAV = [
  { href: "/", id: "overview", label: "Overview", icon: "◧" },
  { href: "/revenue", id: "revenue", label: "Revenue & profit", icon: "$" },
  { href: "/farms", id: "farms", label: "Farms", icon: "❖" },
  { href: "/orders", id: "orders", label: "Orders & plans", icon: "⇄" },
  { href: "/tokens", id: "tokens", label: "Tokens", icon: "◎" },
  { href: "/audit", id: "audit", label: "Audit log", icon: "☰" },
];

interface Ctx { token: string; email: string; expire: () => void }
const AdminCtx = createContext<Ctx | null>(null);
/** The signed-in admin session. Only available to pages rendered inside the gate. */
export const useAdmin = () => { const c = useContext(AdminCtx); if (!c) throw new Error("useAdmin outside the admin gate"); return c; };

function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2.5" aria-label="Admin home">
      <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-brand to-brand-2 shadow-glow">
        <svg viewBox="0 0 24 24" className="size-5 text-white" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3l8 3.5v5.5c0 5-3.4 7.7-8 9-4.6-1.3-8-4-8-9V6.5z" /></svg>
      </span>
      <span className="leading-tight"><span className="block text-base font-bold tracking-tight">{APP_NAME}</span><span className="block text-[10px] font-semibold uppercase tracking-widest text-muted">Operator console</span></span>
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
      {IS_LOCAL && (
        <p className="rounded-xl border border-dashed border-line px-3 py-2 text-xs text-muted" data-testid="admin-demo-hint">
          Local demo login: <span className="text-ink">admin@demo.com</span> / <span className="text-ink">Admin@123</span>{" "}
          <button type="button" className="text-brand hover:underline" onClick={() => { setEmail("admin@demo.com"); setPassword("Admin@123"); }} data-testid="admin-demo-fill">fill in</button>
        </p>
      )}
    </form>
  );
}

/** Everything in the console sits behind a sign-in (e-mail + password, or Google). A wallet is only needed later, for on-chain actions. */
export function Shell({ children }: { children: React.ReactNode }) {
  const mounted = useMounted();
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
  return (
    <AdminCtx.Provider value={{ token: session.token, email: session.email, expire }}>
      <div className="min-h-screen lg:grid lg:grid-cols-[240px_1fr]" data-testid="admin-page" data-admin={session.email}>
        <aside className="border-line lg:sticky lg:top-0 lg:h-screen lg:border-r">
          <div className="flex items-center justify-between gap-3 px-4 py-4 lg:block lg:space-y-6 lg:px-5 lg:py-6">
            <Brand />
            <span className={cn("hidden rounded-md px-2 py-1 text-[10px] font-bold uppercase lg:inline-block", IS_LOCAL ? "bg-warn/15 text-warn" : "bg-up/15 text-up")}>{IS_LOCAL ? "Local devnet" : "Testnet"}</span>
          </div>
          <nav className="flex gap-1 overflow-x-auto px-3 pb-3 lg:flex-col lg:px-3" aria-label="Admin sections" data-testid="admin-nav">
            {NAV.map((n) => (
              <Link key={n.id} href={n.href} data-testid={`admin-nav-${n.id}`} aria-current={active(n.href) ? "page" : undefined}
                className={cn("flex items-center gap-3 whitespace-nowrap rounded-xl px-3.5 py-2.5 text-sm font-medium transition", active(n.href) ? "bg-white/8 text-ink" : "text-muted hover:bg-white/5 hover:text-ink")}>
                <span className="w-4 text-center text-faint" aria-hidden>{n.icon}</span>{n.label}
              </Link>
            ))}
          </nav>
          <div className="hidden px-5 pb-6 pt-8 text-xs text-muted lg:absolute lg:bottom-0 lg:block lg:w-full">
            <a href={USER_APP_URL} className="hover:text-ink" data-testid="admin-user-app-link">← Open the exchange</a>
          </div>
        </aside>

        <div className="min-w-0">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-8">
            <p className="text-sm text-muted">Signed in as <span className="text-ink" data-testid="admin-who">{session.email}</span> · actions are recorded in the audit log</p>
            <div className="flex items-center gap-2">
              <span data-testid="admin-wallet-slot"><ConnectButton label="Connect wallet" chainStatus="icon" showBalance={false} accountStatus={{ smallScreen: "avatar", largeScreen: "address" }} /></span>
              <button className="btn-secondary !py-2" onClick={signOut} data-testid="admin-signout">Sign out</button>
            </div>
          </header>
          <main className="mx-auto w-full max-w-6xl px-4 pb-16 pt-6 sm:px-8 sm:pt-8">{children}</main>
        </div>
      </div>
    </AdminCtx.Provider>
  );
}
