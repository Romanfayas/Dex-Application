"use client";

import { CHAINS, NETWORK, isDeployed, net } from "@/lib/config";
import { useSelectChain } from "@/hooks/useChain";

/** Shown instead of the app when this chain has no contracts yet, so nobody sees a broken swap screen. */
export function NotDeployed() {
  const select = useSelectChain();
  return (
    <div className="mx-auto max-w-lg py-20 text-center" data-testid="not-deployed">
      <div className="mx-auto mb-5 grid size-14 place-items-center rounded-2xl border border-line bg-white/4 text-2xl">⛓</div>
      <h1 className="text-2xl font-bold tracking-tight">Not live on {net.name} yet</h1>
      <p className="mt-3 text-muted">The exchange contracts have not been deployed to this network. Switch to a network that is live, or ask the team to deploy.</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {CHAINS.filter((c) => c.id !== NETWORK && isDeployed(c.id)).map((c) => (
          <button key={c.id} className="btn-secondary" onClick={() => void select(c.id)}>Use {c.name}</button>
        ))}
      </div>
    </div>
  );
}
