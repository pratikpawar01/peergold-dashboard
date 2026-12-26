import { createAppKit } from "@reown/appkit/react";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { bscTestnet } from "@reown/appkit/networks";
import { createPublicClient, fallback, http } from "viem";

export const projectId = "5e80e35f96a4069c72d30027b1c118f1";
export const networks = [bscTestnet];

// Use BNB Chain's public Testnet RPCs for contract reads and receipt polling.
// AppKit's default WalletConnect relay RPC is not used for these JSON-RPC reads.
const bscTestnetTransport = fallback([
  http("https://bsc-testnet-dataseed.bnbchain.org", { timeout: 15_000, retryCount: 1 }),
  http("https://bsc-testnet.bnbchain.org", { timeout: 15_000, retryCount: 1 }),
  http("https://bsc-prebsc-dataseed.bnbchain.org", { timeout: 15_000, retryCount: 1 }),
]);

// Explicit read client: token metadata/balance/receipt reads must not fall back
// to WalletConnect's relay RPC, which can return malformed eth_call payloads.
export const peergoldReadClient = createPublicClient({
  chain: bscTestnet,
  transport: bscTestnetTransport,
});

const wagmiAdapter = new WagmiAdapter({
  projectId,
  networks,
  transports: { [bscTestnet.id]: bscTestnetTransport },
});
export const wagmiConfig = wagmiAdapter.wagmiConfig;

createAppKit({
  adapters: [wagmiAdapter],
  projectId,
  networks,
  defaultNetwork: bscTestnet,
  metadata: {
    name: "PEERORBIT",
    description: "PEERORBIT BNB Smart Chain wallet verification",
    url: typeof window !== "undefined" ? window.location.origin : "https://peerorbit.app",
    icons: []
  },
  features: { analytics: false, email: false, socials: false },
  allWallets: "SHOW",
  themeMode: "dark",
  themeVariables: {
    "--w3m-font-family": "'Plus Jakarta Sans', sans-serif",
    "--w3m-accent": "#c9a64a",
    "--w3m-color-mix": "#171323",
    "--w3m-color-mix-strength": 35,
    "--w3m-border-radius-master": "2px"
  }
});
