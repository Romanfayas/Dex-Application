"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { APP_NAME } from "@/lib/config";
import { cn } from "@/lib/format";

const NAV = [
  { href: "/swap", label: "Swap" },
  { href: "/pools", label: "Pools" },
  { href: "/liquidity", label: "Liquidity" },
  { href: "/farms", label: "Farms" },
  { href: "/launch", label: "Launch" },
  { href: "/portfolio", label: "Portfolio" },
  { href: "/explore", label: "Explore" },
  { href: "/history", label: "History" },
  { href: "/faucet", label: "Faucet" },
];

export function Header() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const active = (href: string) => path.startsWith(href);
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-bg/70 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
        <Link href="/" className="flex items-center gap-2.5" aria-label={`${APP_NAME} home`}>
          <span className="grid size-9 place-items-center rounded-xl bg-gradient-to-br from-brand to-brand-2 shadow-glow">
            <svg viewBox="0 0 24 24" className="size-5 text-white" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8h13l-3-3M20 16H7l3 3" /></svg>
          </span>
          <span className="text-lg font-bold tracking-tight">{APP_NAME}</span>
        </Link>

        <nav className="ml-4 hidden items-center gap-1 md:flex" aria-label="Main">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href}
              className={cn("rounded-xl px-3.5 py-2 text-sm font-medium transition", active(n.href) ? "bg-white/8 text-ink" : "text-muted hover:bg-white/5 hover:text-ink")}>
              {n.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <ConnectButton chainStatus="icon" showBalance={false} accountStatus={{ smallScreen: "avatar", largeScreen: "full" }} />
          <button className="btn-secondary !px-3 md:hidden" onClick={() => setOpen((o) => !o)} aria-label="Menu" aria-expanded={open}>☰</button>
        </div>
      </div>
      {open && (
        <nav className="fade-in border-t border-line bg-bg/95 px-4 py-2 md:hidden" aria-label="Mobile">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} onClick={() => setOpen(false)}
              className={cn("block rounded-xl px-3 py-3 text-sm font-medium", active(n.href) ? "bg-white/8" : "text-muted")}>
              {n.label}
            </Link>
          ))}
        </nav>
      )}
    </header>
  );
}
