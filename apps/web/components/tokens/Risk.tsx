import Link from "next/link";
import { cn } from "@/lib/format";
import type { TokenRisk } from "@/lib/types";

const tone = { high: "border-down/40 bg-down/10 text-down", warn: "border-warn/40 bg-warn/10 text-warn", info: "border-line bg-white/5 text-muted", none: "" } as const;

/** Compact badge for tables: only shows for warn/high (info-level flags are not worth the noise). */
export function RiskBadge({ risk }: { risk?: TokenRisk }) {
  if (!risk || (risk.level !== "warn" && risk.level !== "high")) return null;
  const top = risk.flags.filter((f) => f.level === risk.level).map((f) => f.label).join(", ");
  return (
    <span className={cn("ml-2 inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide", tone[risk.level])}
      title={top} data-testid="risk-badge" data-level={risk.level}>
      {risk.level === "high" ? "High risk" : "Caution"}
    </span>
  );
}

/** Full list of risk flags (token page). */
export function RiskPanel({ risk }: { risk?: TokenRisk }) {
  if (!risk || risk.flags.length === 0) return <p className="text-sm text-up" data-testid="token-risk">No risk flags: this token has healthy liquidity and an established price.</p>;
  return (
    <ul className="space-y-2" data-testid="token-risk">
      {risk.flags.map((f) => (
        <li key={f.code} className={cn("rounded-xl border px-3 py-2 text-sm", tone[f.level])} data-flag={f.code}>
          <span className="font-semibold">{f.label}.</span> <span className="opacity-90">{f.detail}</span>
        </li>
      ))}
    </ul>
  );
}

/** Banner shown on the swap card when a selected token carries warn/high flags. */
export function RiskWarning({ items }: { items: { symbol: string; address: string; risk?: TokenRisk }[] }) {
  const flagged = items.filter((i) => i.risk && (i.risk.level === "warn" || i.risk.level === "high"));
  if (flagged.length === 0) return null;
  const high = flagged.some((i) => i.risk!.level === "high");
  return (
    <div className={cn("fade-in mt-3 rounded-2xl border px-4 py-3 text-sm", high ? tone.high : tone.warn)} role="alert" data-testid="risk-warning" data-level={high ? "high" : "warn"}>
      {flagged.map((i) => (
        <p key={i.address}>
          <span className="font-semibold">{i.symbol}:</span>{" "}
          {i.risk!.flags.filter((f) => f.level === "warn" || f.level === "high").map((f) => f.label).join(" · ")}.{" "}
          <Link href={`/tokens/${i.address}`} className="underline underline-offset-2">Details</Link>
        </p>
      ))}
    </div>
  );
}
