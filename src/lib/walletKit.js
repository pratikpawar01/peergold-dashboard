import { createAppKit } from "@reown/appkit/react";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { bsc, bscTestnet } from "@reown/appkit/networks";
import { createPublicClient, fallback, http } from "viem";

export const projectId = "5e80e35f96a4069c72d30027b1c118f1";
export const ACTIVE_CHAIN_ID = Number(import.meta.env.VITE_PEERGOLD_CHAIN_ID || 97);
export const IS_MAINNET = ACTIVE_CHAIN_ID === 56;
export const ACTIVE_CHAIN = IS_MAINNET ? bsc : bscTestnet;
export const EXPLORER_BASE_URL = IS_MAINNET ? "https://bscscan.com" : "https://testnet.bscscan.com";
export const TOKEN_DECIMALS = Number(import.meta.env.VITE_PEERGOLD_TOKEN_DECIMALS || (IS_MAINNET ? 18 : 6));
export const PH_TOTAL_UNITS = 20n * (10n ** BigInt(TOKEN_DECIMALS));
export const networks = [ACTIVE_CHAIN];

const customMainnetRpc = String(import.meta.env.VITE_PEERGOLD_RPC_URL || "").trim();
const activeTransport = IS_MAINNET
  ? fallback([
      ...(customMainnetRpc ? [http(customMainnetRpc, { timeout: 15_000, retryCount: 1 })] : []),
      http("https://bsc-dataseed.binance.org", { timeout: 15_000, retryCount: 1 }),
      http("https://bsc-dataseed1.defibit.io", { timeout: 15_000, retryCount: 1 }),
      http("https://bsc-dataseed1.ninicoin.io", { timeout: 15_000, retryCount: 1 }),
      http("https://bsc.publicnode.com", { timeout: 15_000, retryCount: 1 }),
    ])
  : fallback([
      http("https://bsc-testnet-dataseed.bnbchain.org", { timeout: 15_000, retryCount: 1 }),
      http("https://bsc-testnet.bnbchain.org", { timeout: 15_000, retryCount: 1 }),
      http("https://bsc-prebsc-dataseed.bnbchain.org", { timeout: 15_000, retryCount: 1 }),
    ]);

// Explicit read client: token metadata/balance/receipt reads must not fall back
// to WalletConnect's relay RPC, which can return malformed eth_call payloads.
export const peergoldReadClient = createPublicClient({
  chain: ACTIVE_CHAIN,
  transport: activeTransport,
});

const wagmiAdapter = new WagmiAdapter({
  projectId,
  networks,
  transports: { [ACTIVE_CHAIN.id]: activeTransport },
});
export const wagmiConfig = wagmiAdapter.wagmiConfig;

const appOrigin = typeof window !== "undefined" ? window.location.origin : "https://peerorbit.org";

createAppKit({
  adapters: [wagmiAdapter],
  projectId,
  networks,
  defaultNetwork: ACTIVE_CHAIN,
  allowUnsupportedChain: true,
  metadata: {
    name: "PEERORBIT",
    description: "PEERORBIT BNB Smart Chain wallet verification",
    url: appOrigin,
    icons: [`${appOrigin}/apple-touch-icon.png`, `${appOrigin}/favicon.png`]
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
