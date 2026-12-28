"use client";

import { RainbowKitProvider, darkTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { WagmiProvider } from "wagmi";
import { ToastProvider } from "@/components/ui/Toast";
import { wagmiConfig } from "@/lib/wagmi";
import { ChainProvider } from "@/components/ChainProvider";

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: 1, refetchOnWindowFocus: false } } }));
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider modalSize="compact" theme={darkTheme({ accentColor: "#f5f6f8", accentColorForeground: "#040406", borderRadius: "large", overlayBlur: "small" })}>
          <ToastProvider><ChainProvider>{children}</ChainProvider></ToastProvider>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
