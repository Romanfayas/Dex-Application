"use client";

import { useEffect, useRef, useState } from "react";
import { useSettings } from "@/hooks/useSettings";
import { cn } from "@/lib/format";

const PRESETS = [10, 50, 100];

export function SettingsPopover() {
  const { settings, update } = useSettings();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [custom, setCustom] = useState("");

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  const customBps = Number(custom) * 100;
  const warn = settings.slippageBps > 500 ? "High slippage: your trade may be front-run" : settings.slippageBps < 10 ? "Very low slippage: your trade may fail" : null;

  return (
    <div className="relative" ref={ref}>
      <button className="btn-ghost !p-2" onClick={() => setOpen((o) => !o)} aria-label="Settings" aria-expanded={open} data-testid="settings-btn">
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
      </button>
      {open && (
        <div className="modal-in absolute right-0 top-11 z-30 w-80 rounded-2xl border border-line-2 bg-card-2 p-4 shadow-2xl" role="dialog" aria-label="Swap settings">
          <p className="label mb-2">Max slippage</p>
          <div className="flex items-center gap-2">
            {PRESETS.map((p) => (
              <button key={p} onClick={() => { update({ slippageBps: p }); setCustom(""); }}
                className={cn("btn-secondary flex-1 !py-2", settings.slippageBps === p && !custom && "!border-brand !bg-brand/15")}>{p / 100}%</button>
            ))}
            <div className={cn("card-flat flex w-24 items-center px-3", custom && "!border-brand")}>
              <input className="input py-2 text-right text-sm" inputMode="decimal" placeholder="Custom" value={custom}
                onChange={(e) => {
                  const v = e.target.value.replace(/[^0-9.]/g, "");
                  setCustom(v);
                  const bps = Math.round(Number(v) * 100);
                  if (v && bps > 0 && bps <= 5000) update({ slippageBps: bps });
                }} aria-label="Custom slippage" />
              <span className="text-sm text-muted">%</span>
            </div>
          </div>
          {custom && (customBps <= 0 || customBps > 5000) && <p className="mt-2 text-xs text-down">Enter a value between 0.01% and 50%</p>}
          {warn && <p className="mt-2 text-xs text-warn">{warn}</p>}

          <p className="label mb-2 mt-4">Transaction deadline</p>
          <div className="card-flat flex items-center px-3">
            <input className="input py-2 text-sm" inputMode="numeric" value={settings.deadlineMin} aria-label="Deadline minutes"
              onChange={(e) => { const n = Number(e.target.value.replace(/\D/g, "")); update({ deadlineMin: Math.min(Math.max(n || 1, 1), 180) }); }} />
            <span className="text-sm text-muted">minutes</span>
          </div>
        </div>
      )}
    </div>
  );
}
