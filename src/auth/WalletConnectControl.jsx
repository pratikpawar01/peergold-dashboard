import React, { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useAppKit } from "@reown/appkit/react";
import { useAccount, useChainId, useSignMessage, useSwitchChain } from "wagmi";
import { apiRequest } from "../lib/api";
import "./WalletConnectControl.css";

const BSC_CHAIN_ID = 97;
const CONNECTED_WALLET_KEY = "peergold-connected-wallet";
const WALLET_SESSION_KEY = "peergold-wallet-session";
const short = (value) => value ? `${value.slice(0, 6)}…${value.slice(-4)}` : "";

export default function WalletConnectControl({ onLinked }) {
  const { open } = useAppKit();
  const { address, isConnected } = useAccount();
  const chainId = useChainId();
  const { signMessageAsync, isPending: signing } = useSignMessage();
  const { switchChainAsync, isPending: switching } = useSwitchChain();
  const [verifiedAddress, setVerifiedAddress] = useState("");
  const [walletSession, setWalletSession] = useState(() => sessionStorage.getItem(WALLET_SESSION_KEY) || "");
  const [statusLoading, setStatusLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState(false);

  const refreshStatus = useCallback(async () => {
    try {
      const result = await apiRequest("/wallet/status");
      const saved = result.verified ? (result.walletAddress || "") : "";
      setVerifiedAddress(saved);
      if (saved) onLinked?.(saved);
    } catch (error) {
      setMessage(error.message || "Unable to check wallet status.");
    } finally {
      setStatusLoading(false);
    }
  }, [onLinked]);

  useEffect(() => { refreshStatus(); }, [refreshStatus]);
  useEffect(() => {
    if (isConnected && address) sessionStorage.setItem(CONNECTED_WALLET_KEY, address);
    else sessionStorage.removeItem(CONNECTED_WALLET_KEY);
  }, [address, isConnected]);

  useEffect(() => {
    if (!success) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setSuccess(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [success]);

  const linked = Boolean(verifiedAddress);
  const sameWallet = Boolean(linked && address && verifiedAddress.toLowerCase() === address.toLowerCase());
  const wrongWallet = Boolean(isConnected && linked && !sameWallet);
  const needsAuthorization = Boolean(isConnected && sameWallet && !walletSession);
  useEffect(() => {
    let active = true;
    if (wrongWallet && address) {
      apiRequest(`/wallet/check?address=${encodeURIComponent(address)}`)
        .then(() => { if (active) setMessage("This wallet address is not linked with your PEERGOLD ID."); })
        .catch((error) => { if (active) setMessage(error.message || "This wallet address is not linked with your PEERGOLD ID."); });
    } else if (isConnected && !linked && chainId !== BSC_CHAIN_ID) {
      setMessage("Switch to BNB Testnet to verify your wallet.");
    } else setMessage("");
    return () => { active = false; };
  }, [wrongWallet, address, isConnected, linked, chainId]);

  const verify = async () => {
    if (!address || !isConnected) return setMessage("Connect a wallet first.");
    setBusy(true); setMessage("");
    try {
      if (chainId !== BSC_CHAIN_ID) await switchChainAsync({ chainId: BSC_CHAIN_ID });
      const challenge = await apiRequest("/wallet/nonce", { method: "POST", headers: { "X-Connected-Wallet": address }, body: JSON.stringify({ address, chainId: BSC_CHAIN_ID }) });
      const signature = await signMessageAsync({ message: challenge.message });
      const result = await apiRequest("/wallet/verify", { method: "POST", headers: { "X-Connected-Wallet": address }, body: JSON.stringify({ challengeId: challenge.challengeId, address, signature }) });
      setVerifiedAddress(result.walletAddress);
      if (result.walletSessionToken) {
        sessionStorage.setItem(WALLET_SESSION_KEY, result.walletSessionToken);
        setWalletSession(result.walletSessionToken);
      }
      onLinked?.(result.walletAddress); setSuccess(true); setMessage("");
    } catch (error) {
      setMessage(error?.shortMessage || error?.message || "Wallet verification failed.");
    } finally { setBusy(false); }
  };

  const openWallet = () => { setMessage(""); open({ view: wrongWallet ? "Connect" : sameWallet ? "Account" : "Connect", namespace: "eip155" }); };
  const pending = busy || signing || switching || statusLoading;

  const portalTarget = typeof document !== "undefined"
    ? (document.querySelector(".pg-shell") || document.body)
    : null;

  const successModal = success && (
    <div className="pg-wallet-success-backdrop" role="presentation" onClick={() => setSuccess(false)}>
      <div className="pg-wallet-success-host">
        <section
          className="pg-wallet-success-glass"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pg-wallet-success-title"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="pg-wc-bevel-line" aria-hidden="true" />
          <div className="pg-wc-aura-wrap">
            <div className="pg-wc-aura" aria-hidden="true" />
            <span className="pg-wallet-success-check" aria-hidden="true">✓</span>
          </div>
          <p className="pg-wc-eyebrow">WEB3 BEP-20</p>
          <h3 id="pg-wallet-success-title">Wallet Linked Successfully</h3>
          <p>Your wallet is now permanently linked to your PEERGOLD ID.</p>
          <strong>{short(verifiedAddress)}</strong>
          <button type="button" onClick={() => setSuccess(false)}>Done</button>
        </section>
      </div>
    </div>
  );

  return (
    <div className="pg-wallet-control">
      <button
        type="button"
        className={`pg-wallet-connect ${sameWallet ? "is-connected" : wrongWallet ? "is-disconnected is-mismatch" : "is-disconnected"}`}
        onClick={openWallet}
        disabled={statusLoading}
        title={sameWallet ? verifiedAddress : "Connect your PEERGOLD wallet"}
      >
        <span className="pg-connection-dot" aria-hidden="true" />
        <span>{sameWallet ? short(verifiedAddress) : "Connect Wallet"}</span>
      </button>
      <div className="pg-wallet-control-meta">
        <span className={`pg-wallet-control-status ${sameWallet ? "is-online" : "is-offline"}`}>
          {sameWallet ? "Wallet linked" : wrongWallet ? "Wallet mismatch" : "Wallet disconnected"}
        </span>
        {wrongWallet && (
          <button type="button" className="pg-wallet-verify-compact" onClick={openWallet}>
            Switch Wallet
          </button>
        )}
        {isConnected && !wrongWallet && (!linked || needsAuthorization) && (
          <button type="button" className="pg-wallet-verify-compact" onClick={verify} disabled={pending}>
            {pending ? "Verifying…" : linked ? "Authorize wallet" : "Verify ownership"}
          </button>
        )}
      </div>
      {message && <div className="pg-wallet-control-message" role="alert">{message}</div>}
      {successModal && (portalTarget ? createPortal(successModal, portalTarget) : successModal)}
    </div>
  );
}
