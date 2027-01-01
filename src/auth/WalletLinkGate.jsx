import React, { useCallback, useEffect, useState } from "react";
import { useAppKit } from "@reown/appkit/react";
import { useAccount, useChainId, useSignMessage, useSwitchChain } from "wagmi";
import { apiRequest } from "../lib/api";
import { ACTIVE_CHAIN_ID as BSC_CHAIN_ID } from "../lib/walletKit";
import "./WalletLinkGate.css";

const WALLET_SESSION_KEY = "peergold-wallet-session";

export default function WalletLinkGate({ session, onVerified, onLogout }) {
  const { open } = useAppKit();
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { switchChainAsync, isPending: switching } = useSwitchChain();
  const { signMessageAsync, isPending: signing } = useSignMessage();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [verifiedAddress, setVerifiedAddress] = useState("");

  const refreshStatus = useCallback(async () => {
    try {
      const result = await apiRequest("/wallet/status");
      if (result.verified && result.walletAddress) {
        setVerifiedAddress(result.walletAddress);
        onVerified({ ...session, user: { ...session.user, verifiedWalletAddress: result.walletAddress } });
      }
    } catch (error) {
      setMessage(error.message || "Could not check wallet-link status.");
    } finally { setLoading(false); }
  }, [onVerified, session]);

  useEffect(() => { refreshStatus(); }, [refreshStatus]);

  useEffect(() => {
    if (isConnected && chainId !== BSC_CHAIN_ID) setMessage("Switch to BNB Smart Chain to continue.");
    else if (isConnected) setMessage("");
  }, [isConnected, chainId]);

  const verifyWallet = async () => {
    if (!isConnected || !address) { setMessage("Connect a wallet to continue."); return; }
    setBusy(true); setMessage("");
    try {
      if (chainId !== BSC_CHAIN_ID) await switchChainAsync({ chainId: BSC_CHAIN_ID });
      const challenge = await apiRequest("/wallet/nonce", {
        method: "POST", body: JSON.stringify({ address, chainId: BSC_CHAIN_ID })
      });
      const signature = await signMessageAsync({ message: challenge.message });
      const result = await apiRequest("/wallet/verify", {
        method: "POST", body: JSON.stringify({ challengeId: challenge.challengeId, address, signature })
      });
      setVerifiedAddress(result.walletAddress);
      if (result.walletSessionToken) sessionStorage.setItem(WALLET_SESSION_KEY, result.walletSessionToken);
      onVerified({ ...session, user: { ...session.user, verifiedWalletAddress: result.walletAddress } });
    } catch (error) {
      setMessage(error?.shortMessage || error?.message || "Wallet verification failed. Please try again.");
    } finally { setBusy(false); }
  };

  if (loading) return <div className="pg-wallet-gate"><div className="pg-wallet-gate-card">Checking your PEERORBIT wallet status…</div></div>;
  if (verifiedAddress) return null;

  return <main className="pg-wallet-gate">
    <section className="pg-wallet-gate-card">
      <div className="pg-wallet-gate-mark">PG</div>
      <p className="pg-wallet-gate-eyebrow">ACCOUNT SECURITY</p>
      <h1>Link your wallet</h1>
      <p className="pg-wallet-gate-copy">Connect and verify ownership of one wallet on BNB Smart Chain. Wallet linking is required before you can access your PEERORBIT dashboard.</p>
      <div className="pg-wallet-network"><span className="pg-wallet-network-dot"/> BNB Smart Chain <b>Chain ID {BSC_CHAIN_ID}</b></div>
      {isConnected && <div className="pg-wallet-connected-address">Connected: <strong>{address.slice(0, 8)}…{address.slice(-6)}</strong></div>}
      <button className="pg-wallet-primary" type="button" onClick={() => open({ view: "Connect", namespace: "eip155" })} disabled={busy || switching || signing}>
        {isConnected ? "Change / select wallet" : "Connect wallet"}
      </button>
      {isConnected && <button className="pg-wallet-primary pg-wallet-verify" type="button" onClick={verifyWallet} disabled={busy || switching || signing}>
        {busy || switching || signing ? "Verifying…" : "Sign message & verify ownership"}
      </button>}
      {message && <p className="pg-wallet-error" role="alert">{message}</p>}
      <p className="pg-wallet-disclaimer">You'll sign a one-time verification message. This does not send a transaction or charge gas. Never share your seed phrase or private key.</p>
      <button className="pg-wallet-logout" type="button" onClick={onLogout}>Sign out</button>
    </section>
  </main>;
}
