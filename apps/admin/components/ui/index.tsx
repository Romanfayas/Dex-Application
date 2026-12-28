"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/format";

export { Select, type SelectOption, type SelectProps } from "./Select";
export { ChainBadge, chainMeta, type ChainVisual } from "./ChainBadge";

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton", className)} />;
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cn("spinner", className)} />;
}

type IconToken = { symbol: string; color?: string | null };
export function TokenIcon({ token, size = 28 }: { token?: IconToken; size?: number }) {
  const sym = (token?.symbol ?? "?").replace(/^t/, "");
  const color = token?.color ?? "#e8c99b";
  return (
    <span
      className="inline-grid shrink-0 place-items-center rounded-full font-bold text-white shadow-inner ring-1 ring-white/15"
      style={{ width: size, height: size, fontSize: size * 0.34, background: `linear-gradient(135deg, ${color}, ${color}99 60%, #0008)` }}
      aria-hidden
    >
      {sym.slice(0, sym.length > 3 ? 2 : 3).toUpperCase()}
    </span>
  );
}

export function PairIcons({ a, b, size = 28 }: { a?: IconToken; b?: IconToken; size?: number }) {
  return (
    <span className="inline-flex items-center">
      <TokenIcon token={a} size={size} />
      <span style={{ marginLeft: -size * 0.3 }}><TokenIcon token={b} size={size} /></span>
    </span>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [open, onClose]);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fade-in fixed inset-0 z-[90] grid place-items-center bg-black/65 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()} role="dialog" aria-modal="true" aria-label={title}>
      <div className={cn("modal-in card max-h-[90vh] w-full overflow-hidden !bg-card shadow-2xl", wide ? "max-w-lg" : "max-w-md")}>
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 className="text-base font-semibold">{title}</h2>
          <button className="btn-ghost !p-1.5" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="max-h-[calc(90vh-64px)] overflow-y-auto">{children}</div>
      </div>
    </div>,
    document.body
  );
}

export function Change({ value, className }: { value?: number; className?: string }) {
  if (value === undefined || Number.isNaN(value)) return <span className="text-faint">-</span>;
  const up = value >= 0;
  return <span className={cn("tabular font-medium", up ? "text-up" : "text-down", className)}>{up ? "▲" : "▼"} {Math.abs(value).toFixed(2)}%</span>;
}

export function EmptyState({ title, hint, action }: { title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="grid place-items-center gap-2 px-6 py-14 text-center">
      <div className="grid size-12 place-items-center rounded-2xl border border-line bg-white/4 text-xl text-faint">∅</div>
      <p className="font-semibold">{title}</p>
      {hint && <p className="max-w-sm text-sm text-muted">{hint}</p>}
      {action}
    </div>
  );
}

export function StatCard({ label, value, sub, loading, valueClassName }: { label: string; value: React.ReactNode; sub?: React.ReactNode; loading?: boolean; valueClassName?: string }) {
  return (
    <div className="card p-5 transition hover:border-line-2">
      <p className="label">{label}</p>
      {loading ? <Skeleton className="mt-3 h-8 w-32" /> : <p className={cn("tabular mt-2 text-2xl font-semibold tracking-tight text-ink sm:text-3xl", valueClassName)}>{value}</p>}
      {sub && <p className="mt-1.5 text-xs text-muted">{sub}</p>}
    </div>
  );
}

export function ErrorBox({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="card-flat flex items-center justify-between gap-3 border-down/30 px-4 py-3 text-sm text-down">
      <span>{message}</span>
      {onRetry && <button className="btn-secondary !py-1.5" onClick={onRetry}>Retry</button>}
    </div>
  );
}
