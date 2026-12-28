"use client";

import { cn } from "@/lib/format";

export interface ChainVisual {
  color: string;
  dotClass: string;
  glow: string;
  borderClass: string;
  badgeBg: string;
  glyph: "eth" | "bnb" | "local";
}

const CHAIN_META: Record<string, ChainVisual> = {
  sepolia: {
    color: "#627EEA",
    dotClass: "bg-[#627EEA]",
    glow: "rgba(98, 126, 234, 0.18)",
    borderClass: "border-[#627EEA]/35",
    badgeBg: "rgba(98, 126, 234, 0.16)",
    glyph: "eth",
  },
  ethereum: {
    color: "#627EEA",
    dotClass: "bg-[#627EEA]",
    glow: "rgba(98, 126, 234, 0.18)",
    borderClass: "border-[#627EEA]/35",
    badgeBg: "rgba(98, 126, 234, 0.16)",
    glyph: "eth",
  },
  "bsc-testnet": {
    color: "#F3BA2F",
    dotClass: "bg-[#F3BA2F]",
    glow: "rgba(243, 186, 47, 0.16)",
    borderClass: "border-[#F3BA2F]/35",
    badgeBg: "rgba(243, 186, 47, 0.16)",
    glyph: "bnb",
  },
  bsc: {
    color: "#F3BA2F",
    dotClass: "bg-[#F3BA2F]",
    glow: "rgba(243, 186, 47, 0.16)",
    borderClass: "border-[#F3BA2F]/35",
    badgeBg: "rgba(243, 186, 47, 0.16)",
    glyph: "bnb",
  },
  local: {
    color: "#9aa2b1",
    dotClass: "bg-[#9aa2b1]",
    glow: "rgba(154, 162, 177, 0.14)",
    borderClass: "border-white/20",
    badgeBg: "rgba(255, 255, 255, 0.08)",
    glyph: "local",
  },
};

export function chainMeta(id: string): ChainVisual {
  return CHAIN_META[id] ?? CHAIN_META.local;
}

export function ChainBadge({ id, size = 28, className }: { id: string; size?: number; className?: string }) {
  const m = chainMeta(id);
  const iconSize = Math.round(size * 0.56);
  return (
    <span
      className={cn("inline-grid shrink-0 place-items-center rounded-xl border", m.borderClass, className)}
      style={{
        width: size,
        height: size,
        background: `linear-gradient(145deg, ${m.badgeBg}, rgba(10,12,16,0.9))`,
        boxShadow: `inset 0 1px 0 rgba(255,255,255,0.12), 0 6px 18px -6px ${m.glow}`,
        color: m.color,
      }}
      aria-hidden
    >
      {m.glyph === "eth" ? (
        <svg viewBox="0 0 24 24" width={iconSize} height={iconSize} fill="currentColor">
          <path d="M12 2.2 6.2 12 12 15.5 17.8 12 12 2.2Z" opacity="0.95" />
          <path d="M12 16.9 6.2 13.4 12 21.8 17.8 13.4 12 16.9Z" opacity="0.72" />
        </svg>
      ) : m.glyph === "bnb" ? (
        <svg viewBox="0 0 24 24" width={iconSize} height={iconSize} fill="currentColor">
          <path d="M12 3 8.1 6.9l1.8 1.8L12 6.6l2.1 2.1 1.8-1.8L12 3Zm-5.1 5.1L3 12l3.9 3.9 1.8-1.8L6.6 12l2.1-2.1-1.8-1.8Zm10.2 0-1.8 1.8 2.1 2.1-2.1 2.1 1.8 1.8L21 12l-3.9-3.9ZM12 9.9 9.9 12 12 14.1 14.1 12 12 9.9Zm0 7.5-2.1-2.1-1.8 1.8L12 21l3.9-3.9-1.8-1.8L12 17.4Z" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" width={iconSize} height={iconSize} fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="4" y="4" width="16" height="16" rx="3" />
          <path d="M9 12h6M12 9v6" strokeLinecap="round" />
        </svg>
      )}
    </span>
  );
}
