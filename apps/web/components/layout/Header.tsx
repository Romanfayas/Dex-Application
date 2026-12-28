"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { NetworkSwitch } from "@/components/layout/NetworkSwitch";
import { APP_NAME } from "@/lib/config";
import { cn } from "@/lib/format";

const NAV = [
  { href: "/swap", label: "Trade" },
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
    <header className="sticky top-0 z-40 border-b border-line bg-bg/85 backdrop-blur-xl">
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2.5" aria-label={`${APP_NAME} home`}>
          <span className="grid size-8 place-items-center rounded-lg border border-brand/35 bg-gradient-to-br from-brand/25 via-card to-up/10">
            <svg viewBox="0 0 24 24" className="size-4 text-gold" fill="currentColor" aria-hidden>
              <path d="M12 2.2 14.9 9.1 21.8 12l-6.9 2.9L12 21.8l-2.9-6.9L2.2 12l6.9-2.9L12 2.2Z" />
            </svg>
          </span>
          <span className="text-base font-bold tracking-[0.06em] text-white uppercase">{APP_NAME.replace(/\s*DEX$/i, "")}</span>
        </Link>

        <nav className="ml-3 hidden items-center gap-0.5 lg:flex" aria-label="Main">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              className={cn(
                "rounded-full px-3 py-1.5 text-[13px] font-medium transition",
                active(n.href)
                  ? "bg-white/[0.08] text-white"
                  : "text-muted hover:bg-white/[0.04] hover:text-white"
              )}
            >
              {n.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2.5">
          <NetworkSwitch />
          <ConnectButton chainStatus="icon" showBalance={false} accountStatus={{ smallScreen: "avatar", largeScreen: "full" }} />
          <button
            className="btn-secondary !size-9 !p-0 lg:hidden"
            onClick={() => setOpen((o) => !o)}
            aria-label="Menu"
            aria-expanded={open}
          >
            {open ? "✕" : "☰"}
          </button>
        </div>
      </div>

      {open && (
        <nav className="fade-in border-t border-line bg-bg/98 px-4 py-3 lg:hidden" aria-label="Mobile">
          <div className="grid grid-cols-2 gap-1.5">
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                onClick={() => setOpen(false)}
                className={cn(
                  "rounded-xl border px-3.5 py-2.5 text-sm font-medium transition",
                  active(n.href)
                    ? "border-brand/35 bg-brand/10 text-gold"
                    : "border-transparent bg-white/[0.02] text-muted hover:bg-white/[0.05] hover:text-ink"
                )}
              >
                {n.label}
              </Link>
            ))}
          </div>
        </nav>
      )}
    </header>
  );
}
