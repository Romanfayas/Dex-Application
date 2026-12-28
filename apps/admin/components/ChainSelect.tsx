"use client";

import { useQuery } from "@tanstack/react-query";
import { ChainBadge, Select, type SelectOption } from "@/components/ui";
import { CHAINS, IS_MAINNET, NETWORK, net } from "@/lib/config";
import { adminReq } from "@/lib/admin";
import { useSelectChain } from "@/hooks/useChain";

/** Which chain the console is showing. Every page below reads and writes that chain only ("All chains" shows them together). */
export function ChainSelect({ token }: { token: string }) {
  const select = useSelectChain();
  const live = useQuery({
    queryKey: ["chains-live"],
    refetchInterval: 30_000,
    retry: 0,
    queryFn: () => adminReq<{ chains: { id: string; enabled: boolean; reason: string | null }[] }>("/v1/chains", token),
  });

  const options: SelectOption<typeof NETWORK>[] = CHAINS.map((c) => {
    const served = live.data?.chains.find((x) => x.id === c.id);
    const off = served ? !served.enabled : false;
    const isCurrent = c.id === NETWORK;
    return {
      value: c.id,
      label: c.name,
      description: `Chain ${c.chainId} · ${c.native.symbol}`,
      icon: <ChainBadge id={c.id} size={24} className="rounded-lg" />,
      disabled: off,
      testId: `admin-chain-${c.id}`,
      meta: isCurrent ? (
        <span className="rounded-full border border-up/35 bg-up/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-up">
          Active
        </span>
      ) : off ? (
        <span className="rounded-full border border-line bg-white/5 px-2 py-0.5 text-[10px] font-medium text-muted">
          {served?.reason ?? "Unavailable"}
        </span>
      ) : (
        <span className="text-[11px] font-medium text-muted">{c.native.symbol}</span>
      ),
    };
  });

  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="hidden text-xs font-medium uppercase tracking-wider text-muted sm:inline">Chain</span>
      <Select
        value={NETWORK}
        onChange={(v) => void select(v)}
        options={options}
        size="sm"
        align="right"
        minMenuWidth={280}
        ariaLabel={`Chain: ${net.name}`}
        testId="admin-chain-select"
        menuTitle={IS_MAINNET ? "Production networks" : "Switch active network"}
        className="!w-auto min-w-[168px] !rounded-full !py-1.5 !pl-2 !pr-3 text-[13px] sm:min-w-[196px]"
        menuFooter="Each page reads and manages the active network. Use All chains to compare networks side by side."
      />
    </div>
  );
}
