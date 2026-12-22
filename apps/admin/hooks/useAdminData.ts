"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { useAccount, usePublicClient } from "wagmi";
import { useQueryClient } from "@tanstack/react-query";
import { useToast } from "@/components/ui/Toast";
import { adminReq } from "@/lib/admin";
import { ApiError } from "@/lib/api";
import { friendlyError } from "@/lib/format";

/** GET an admin endpoint with the session token; a 401 sends the UI back to sign-in. */
export function useAdminData<T>(path: string, token: string, onExpire: () => void, refetchMs = 5000) {
  return useQuery({
    queryKey: ["admin", path],
    queryFn: async () => {
      try { return await adminReq<T>(path, token); }
      catch (e) { if (e instanceof ApiError && (e.status === 401 || e.status === 403)) onExpire(); throw e; }
    },
    refetchInterval: refetchMs, retry: 0,
  });
}

/** Run an off-chain admin action (POST/DELETE) with a toast and refresh the admin data. */
export function useAdminAction(token: string, onExpire: () => void) {
  const toast = useToast();
  const qc = useQueryClient();
  return useCallback(async (title: string, path: string, method: "POST" | "DELETE", body?: unknown) => {
    try {
      const r = await adminReq(path, token, { method, body });
      toast.push({ kind: "success", title });
      qc.invalidateQueries({ queryKey: ["admin"] });
      qc.invalidateQueries({ queryKey: ["tokens"] });
      return r;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) onExpire();
      toast.push({ kind: "error", title: `${title} failed`, description: friendlyError(e) });
      return null;
    }
  }, [token, onExpire, toast, qc]);
}

/** Send an on-chain admin transaction from the connected wallet, wait for it, then record it in the audit log. */
export function useAdminTx(token: string) {
  const { address } = useAccount();
  const client = usePublicClient();
  const toast = useToast();
  const qc = useQueryClient();
  return useCallback(async (title: string, done: string, auditAction: string, detail: Record<string, unknown>, send: () => Promise<`0x${string}`>) => {
    if (!address || !client) return false;
    const id = toast.push({ kind: "pending", title, description: "Confirm in your wallet" });
    try {
      const hash = await send();
      toast.update(id, { description: "Waiting for confirmation…", txHash: hash });
      const r = await client.waitForTransactionReceipt({ hash });
      if (r.status !== "success") throw new Error("Transaction reverted on-chain");
      await adminReq("/v1/admin/audit", token, { method: "POST", body: { action: auditAction, detail, txHash: hash } }).catch(() => undefined);
      toast.update(id, { kind: "success", title: done, description: undefined, txHash: hash });
      for (const k of ["admin", "farms", "readContracts", "readContract", "launches"]) qc.invalidateQueries({ queryKey: [k] });
      return true;
    } catch (e) {
      toast.update(id, { kind: "error", title: `${title} failed`, description: friendlyError(e) });
      return false;
    }
  }, [address, client, token, toast, qc]);
}
