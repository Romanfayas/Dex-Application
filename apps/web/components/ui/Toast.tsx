"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { txUrl } from "@/lib/config";
import { cn, shortAddr } from "@/lib/format";

type Kind = "success" | "error" | "pending" | "info";
interface ToastData { id: number; kind: Kind; title: string; description?: string; txHash?: string }
interface Api {
  push: (t: Omit<ToastData, "id">) => number;
  update: (id: number, t: Partial<Omit<ToastData, "id">>) => void;
  dismiss: (id: number) => void;
}

const Ctx = createContext<Api>({ push: () => 0, update: () => {}, dismiss: () => {} });
export const useToast = () => useContext(Ctx);

const ICON: Record<Kind, string> = { success: "✓", error: "!", pending: "", info: "i" };
const TONE: Record<Kind, string> = {
  success: "text-up bg-up/15 border-up/30",
  error: "text-down bg-down/15 border-down/30",
  pending: "text-brand bg-brand/15 border-brand/30",
  info: "text-brand-2 bg-brand-2/15 border-brand-2/30",
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<ToastData[]>([]);
  const seq = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    setItems((l) => l.filter((t) => t.id !== id));
    const tm = timers.current.get(id);
    if (tm) clearTimeout(tm);
    timers.current.delete(id);
  }, []);

  const arm = useCallback((id: number, kind: Kind) => {
    const old = timers.current.get(id);
    if (old) clearTimeout(old);
    if (kind === "pending") return;
    timers.current.set(id, setTimeout(() => dismiss(id), kind === "error" ? 9000 : 6000));
  }, [dismiss]);

  const push = useCallback((t: Omit<ToastData, "id">) => {
    const id = seq.current++;
    setItems((l) => [...l.slice(-3), { ...t, id }]);
    arm(id, t.kind);
    return id;
  }, [arm]);

  const update = useCallback((id: number, t: Partial<Omit<ToastData, "id">>) => {
    setItems((l) => l.map((x) => (x.id === id ? { ...x, ...t } : x)));
    if (t.kind) arm(id, t.kind);
  }, [arm]);

  const api = useMemo(() => ({ push, update, dismiss }), [push, update, dismiss]);

  return (
    <Ctx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[100] flex w-[min(92vw,380px)] flex-col gap-2" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} role="status" data-testid="toast" data-kind={t.kind}
            className="toast-in pointer-events-auto flex items-start gap-3 rounded-2xl border border-line-2 bg-card-2/95 p-3.5 shadow-2xl backdrop-blur-xl">
            <span className={cn("mt-0.5 grid size-6 shrink-0 place-items-center rounded-full border text-xs font-bold", TONE[t.kind])}>
              {t.kind === "pending" ? <span className="spinner" /> : ICON[t.kind]}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">{t.title}</p>
              {t.description && <p className="mt-0.5 text-xs leading-relaxed text-muted">{t.description}</p>}
              {t.txHash && (
                <p className="mt-1 text-xs">
                  {txUrl(t.txHash) ? (
                    <a className="text-brand-2 hover:underline" href={txUrl(t.txHash)!} target="_blank" rel="noreferrer">View on Etherscan ↗</a>
                  ) : (
                    <span className="font-mono text-faint">tx {shortAddr(t.txHash)}</span>
                  )}
                </p>
              )}
            </div>
            <button onClick={() => dismiss(t.id)} className="text-faint hover:text-ink" aria-label="Dismiss">✕</button>
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
