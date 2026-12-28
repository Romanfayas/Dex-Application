"use client";

import { RainbowKitProvider, darkTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { WagmiProvider } from "wagmi";
import { wagmiConfig } from "@/lib/wagmi";
import { ToastProvider } from "@/components/ui/Toast";
import { SettingsProvider } from "@/hooks/useSettings";
import { useLiveUpdates } from "@/hooks/useLiveUpdates";
import { ChainProvider } from "@/components/layout/ChainProvider";

function Live() {
  useLiveUpdates();
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: 1, refetchOnWindowFocus: false } } })
  );
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider
          modalSize="compact"
          theme={darkTheme({ accentColor: "#f5f6f8", accentColorForeground: "#040406", borderRadius: "large", overlayBlur: "small" })}
        >
          <SettingsProvider>
            <ToastProvider>
              <ChainProvider>
                <Live />
                {children}
              </ChainProvider>
            </ToastProvider>
          </SettingsProvider>
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
