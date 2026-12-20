import React, { useCallback, useEffect, useRef, useState } from "react";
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
  const [verificationOpen, setVerificationOpen] = useState(false);
  const promptedAddress = useRef("");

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
    if (!success && !verificationOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key !== "Escape" || busy || signing || switching) return;
      setSuccess(false);
      setVerificationOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [success, verificationOpen, busy, signing, switching]);

  const linked = Boolean(verifiedAddress);
  const sameWallet = Boolean(linked && address && verifiedAddress.toLowerCase() === address.toLowerCase());
  const wrongWallet = Boolean(isConnected && linked && !sameWallet);
  const needsAuthorization = Boolean(isConnected && sameWallet && !walletSession);

  // Prompt once for each newly connected address that has not yet been whitelisted.
  // The permanent verified address is loaded from the backend, not browser storage.
  useEffect(() => {
    if (statusLoading || !isConnected || !address || linked || wrongWallet) {
      if (!isConnected) promptedAddress.current = "";
      return;
    }
    const key = address.toLowerCase();
    if (promptedAddress.current !== key) {
      promptedAddress.current = key;
      setMessage("");
      setVerificationOpen(true);
    }
  }, [statusLoading, isConnected, address, linked, wrongWallet]);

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
    const walletWasAlreadyLinked = linked;
    setBusy(true);
    setMessage("");
    try {
      if (chainId !== BSC_CHAIN_ID) await switchChainAsync({ chainId: BSC_CHAIN_ID });
      const challenge = await apiRequest("/wallet/nonce", {
        method: "POST",
        headers: { "X-Connected-Wallet": address },
        body: JSON.stringify({ address, chainId: BSC_CHAIN_ID })
      });
      const signature = await signMessageAsync({ message: challenge.message });
      const result = await apiRequest("/wallet/verify", {
        method: "POST",
        headers: { "X-Connected-Wallet": address },
        body: JSON.stringify({ challengeId: challenge.challengeId, address, signature })
      });
      setVerifiedAddress(result.walletAddress);
      if (result.walletSessionToken) {
        sessionStorage.setItem(WALLET_SESSION_KEY, result.walletSessionToken);
        setWalletSession(result.walletSessionToken);
      }
      setVerificationOpen(false);
      onLinked?.(result.walletAddress);
      if (!walletWasAlreadyLinked) setSuccess(true);
      setMessage("");
    } catch (error) {
      setMessage(error?.shortMessage || error?.message || "Wallet verification failed.");
    } finally {
      setBusy(false);
    }
  };

  const openWallet = () => {
    setMessage("");
    open({ view: wrongWallet ? "Connect" : sameWallet ? "Account" : "Connect", namespace: "eip155" });
  };
  const pending = busy || signing || switching || statusLoading;
  const portalTarget = typeof document !== "undefined"
    ? (document.querySelector(".pg-shell") || document.body)
    : null;

  const verificationModal = verificationOpen && isConnected && !linked && (
    <div className="pg-wallet-success-backdrop pg-wallet-verify-backdrop" role="presentation" onClick={() => !pending && setVerificationOpen(false)}>
      <div className="pg-wallet-success-host pg-wallet-verify-host">
        <section
          className="pg-wallet-success-glass pg-wallet-verify-glass"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pg-wallet-verify-title"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="pg-wc-bevel-line" aria-hidden="true" />
          <button
            type="button"
            className="pg-wallet-verify-close"
            aria-label="Close ownership verification"
            onClick={() => setVerificationOpen(false)}
            disabled={pending}
          >×</button>
          <div className="pg-wc-aura-wrap">
            <div className="pg-wc-aura" aria-hidden="true" />
            <span className="pg-wallet-verify-mark" aria-hidden="true">⌁</span>
          </div>
          <p className="pg-wc-eyebrow">PEERGOLD SECURITY</p>
          <h3 id="pg-wallet-verify-title">Verify Ownership</h3>
          <p>Sign a one-time message to whitelist this wallet.</p>
          <strong>{short(address)}</strong>
          {message && <p className="pg-wallet-verify-error" role="alert">{message}</p>}
          <button type="button" onClick={verify} disabled={pending}>
            {pending ? (switching ? "Switching network…" : signing ? "Awaiting signature…" : "Verifying…") : "Verify Ownership"}
          </button>
          <p className="pg-wallet-verify-footnote">No transaction. No gas fee. Your wallet is verified only once.</p>
        </section>
      </div>
    </div>
  );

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
      {needsAuthorization && (
        <div className="pg-wallet-control-actions">
          <button type="button" className="pg-wallet-verify-compact" onClick={verify} disabled={pending}>
            {pending ? "Authorizing…" : "Authorize wallet"}
          </button>
        </div>
      )}
      {message && !verificationOpen && <div className="pg-wallet-control-message" role="alert">{message}</div>}
      {verificationModal && (portalTarget ? createPortal(verificationModal, portalTarget) : verificationModal)}
      {successModal && (portalTarget ? createPortal(successModal, portalTarget) : successModal)}
    </div>
  );
}
