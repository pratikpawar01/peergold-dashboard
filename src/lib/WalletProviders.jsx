import React from "react";
import { WagmiProvider } from "wagmi";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { wagmiConfig } from "./walletKit";
import { readMemberSession } from "./api";

const queryClient = new QueryClient();

export default function WalletProviders({ children }) {
  const hasRegisteredSession = Boolean(readMemberSession()?.token);
  return <WagmiProvider config={wagmiConfig} reconnectOnMount={hasRegisteredSession}>
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  </WagmiProvider>;
}
