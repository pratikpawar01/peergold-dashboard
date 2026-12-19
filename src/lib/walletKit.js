import { createAppKit } from "@reown/appkit/react";
import { WagmiAdapter } from "@reown/appkit-adapter-wagmi";
import { bscTestnet } from "@reown/appkit/networks";

export const projectId = "5e80e35f96a4069c72d30027b1c118f1";
export const networks = [bscTestnet];

const wagmiAdapter = new WagmiAdapter({ projectId, networks });
export const wagmiConfig = wagmiAdapter.wagmiConfig;

createAppKit({
  adapters: [wagmiAdapter],
  projectId,
  networks,
  defaultNetwork: bscTestnet,
  metadata: {
    name: "PEERGOLD",
    description: "PEERGOLD BNB Testnet wallet verification",
    url: typeof window !== "undefined" ? window.location.origin : "https://peergold.app",
    icons: []
  },
  features: { analytics: false, email: false, socials: false },
  allWallets: "SHOW",
  themeMode: "dark",
  themeVariables: {
    "--w3m-accent": "#c9a64a",
    "--w3m-color-mix": "#171323",
    "--w3m-color-mix-strength": 35,
    "--w3m-border-radius-master": "2px"
  }
});
