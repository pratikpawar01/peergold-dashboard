import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAppKit } from "@reown/appkit/react";
import { useAccount, useChainId, useDisconnect, useSignMessage, useSwitchChain } from "wagmi";
import { apiRequest } from "../lib/api";
import { ACTIVE_CHAIN_ID as BSC_CHAIN_ID } from "../lib/walletKit";
import "./WalletConnectControl.css";

const CONNECTED_WALLET_KEY = "peergold-connected-wallet";
const short = (value) => value ? `${value.slice(0, 6)}…${value.slice(-4)}` : "";

export default function WalletConnectControl({ onLinked }) {
  const { open } = useAppKit();
  const { address, isConnected } = useAccount();
  const { disconnectAsync } = useDisconnect();
  const chainId = useChainId();
  const { signMessageAsync, isPending: signing } = useSignMessage();
  const { switchChainAsync, isPending: switching } = useSwitchChain();
  const [verifiedAddress, setVerifiedAddress] = useState("");
  const [statusLoading, setStatusLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [verifyStage, setVerifyStage] = useState("idle");
  const [message, setMessage] = useState("");
  const [walletConflict, setWalletConflict] = useState(false);
  const [success, setSuccess] = useState(false);
  const [verificationOpen, setVerificationOpen] = useState(false);
  const connectRequested = useRef(false);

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

  useEffect(() => {
    if (!message || verificationOpen) return undefined;
    const autoHide = window.setTimeout(() => setMessage(""), 10000);
    let attachTimer = 0;
    const onDocClick = (event) => {
      if (event.target?.closest?.(".pg-wallet-control")) return;
      setMessage("");
    };
    attachTimer = window.setTimeout(() => {
      document.addEventListener("click", onDocClick);
    }, 0);
    return () => {
      window.clearTimeout(autoHide);
      window.clearTimeout(attachTimer);
      document.removeEventListener("click", onDocClick);
    };
  }, [message, verificationOpen]);

  const linked = Boolean(verifiedAddress);
  const sameWallet = Boolean(linked && address && verifiedAddress.toLowerCase() === address.toLowerCase());
  const wrongWallet = Boolean(isConnected && linked && !sameWallet);

  // Ownership verification is user-initiated only. A provider-restored connection
  // must never open the signature modal on its own when the DApp is reopened.
  useEffect(() => {
    if (!connectRequested.current || statusLoading || !isConnected || !address) return;
    connectRequested.current = false;
    if (!linked) {
      setMessage("");
      setVerificationOpen(true);
    }
  }, [statusLoading, isConnected, address, linked]);

  useEffect(() => {
    let active = true;
    setWalletConflict(false);
    if (isConnected && !linked && address) {
      apiRequest(`/wallet/check?address=${encodeURIComponent(address)}`)
        .then(() => {
          if (!active) return;
          setWalletConflict(false);
          setMessage(chainId !== BSC_CHAIN_ID ? "Switch to BNB Smart Chain to verify your wallet." : "");
        })
        .catch((error) => {
          if (!active) return;
          setWalletConflict(true);
          setMessage(error?.message || "This wallet is already linked to another PEERORBIT ID. Switch or disconnect your wallet.");
        });
    } else if (wrongWallet && address) {
      apiRequest(`/wallet/check?address=${encodeURIComponent(address)}`)
        .then(() => { if (active) setMessage("This wallet address is not linked with your PEERORBIT ID."); })
        .catch((error) => { if (active) setMessage(error.message || "This wallet address is not linked with your PEERORBIT ID."); });
    } else if (isConnected && !linked && chainId !== BSC_CHAIN_ID) {
      setMessage("Switch to BNB Smart Chain to verify your wallet.");
    } else setMessage("");
    return () => { active = false; };
  }, [wrongWallet, address, isConnected, linked, chainId]);

  const disconnectCurrentWallet = async (reopenPicker = false) => {
    try { await disconnectAsync(); } catch { /* wallet disconnect is best-effort */ }
    try {
      sessionStorage.removeItem(CONNECTED_WALLET_KEY);
      localStorage.removeItem("wagmi.recentConnectorId");
    } catch { /* storage may be unavailable */ }
    setWalletConflict(false);
    setVerificationOpen(false);
    setMessage("");
    if (reopenPicker) {
      connectRequested.current = true;
      window.setTimeout(() => open({ view: "Connect", namespace: "eip155" }), 120);
    }
  };

  const verify = async () => {
    if (!address || !isConnected) return setMessage("Connect a wallet first.");
    const walletWasAlreadyLinked = linked;
    setBusy(true);
    setMessage("");
    try {
      if (chainId !== BSC_CHAIN_ID) await switchChainAsync({ chainId: BSC_CHAIN_ID });
      setVerifyStage("nonce");
      const challenge = await apiRequest("/wallet/nonce", {
        method: "POST",
        headers: { "X-Connected-Wallet": address },
        body: JSON.stringify({ address, chainId: BSC_CHAIN_ID })
      });
      // Intentionally no timeout around the wallet signature: the user may
      // take as long as needed to review and approve/reject it in their wallet.
      setVerifyStage("signature");
      const signature = await signMessageAsync({ message: challenge.message });
      setVerifyStage("backend");
      const result = await apiRequest("/wallet/verify", {
        timeoutMs: 60000,
        method: "POST",
        headers: { "X-Connected-Wallet": address },
        body: JSON.stringify({ challengeId: challenge.challengeId, address, signature })
      });
      setVerifiedAddress(result.walletAddress);
      setVerificationOpen(false);
      onLinked?.(result.walletAddress);
      if (!walletWasAlreadyLinked) setSuccess(true);
      setMessage("");
    } catch (error) {
      setMessage(error?.shortMessage || error?.message || "Wallet verification failed.");
    } finally {
      setBusy(false);
      setVerifyStage("idle");
    }
  };

  const openWallet = () => {
    if (isConnected && address && !linked) {
      // If the browser kept another account's already-linked wallet connected,
      // disconnect it and let the user pick a fresh wallet instead of opening
      // the Verify Ownership prompt for the wrong address.
      if (walletConflict) {
        disconnectCurrentWallet(true);
        return;
      }
      connectRequested.current = false;
      setVerificationOpen(true);
      return;
    }
    setMessage("");
    if (!isConnected) connectRequested.current = true;
    open({ view: wrongWallet ? "Connect" : sameWallet ? "Account" : "Connect", namespace: "eip155" });
  };
  const pending = busy || signing || switching;
  const portalTarget = typeof document !== "undefined"
    ? (document.querySelector(".pg-shell") || document.body)
    : null;

  const verificationModal = verificationOpen && isConnected && !linked && (
    <div className="pg-wallet-success-backdrop pg-wallet-verify-backdrop" role="presentation" onClick={() => setVerificationOpen(false)}>
      <div className="pg-wallet-success-host pg-wallet-verify-host">
        <section
          className="pg-wallet-success-glass pg-wallet-verify-glass"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pg-wallet-verify-title"
          onClick={(event) => event.stopPropagation()}
        >
          <div className="pg-wc-bevel-line" aria-hidden="true" />
          <div className="pg-wc-aura-wrap">
            <div className="pg-wc-aura" aria-hidden="true" />
            <span className="pg-wallet-verify-mark" aria-hidden="true">⌁</span>
          </div>
          <p className="pg-wc-eyebrow">PEERORBIT SECURITY</p>
          <h3 id="pg-wallet-verify-title">Verify Ownership</h3>
          <p>Sign a one-time message to whitelist this wallet.</p>
          <strong>{short(address)}</strong>
          {message && <p className="pg-wallet-verify-error" role="alert">{message}</p>}
          <button type="button" onClick={verify} disabled={pending || walletConflict}>
            {pending ? (switching ? "Switching network…" : verifyStage === "nonce" ? "Preparing secure request…" : verifyStage === "signature" || signing ? "Waiting for wallet approval…" : verifyStage === "backend" ? "Confirming ownership…" : "Working…") : walletConflict ? "Wallet Linked to Another ID" : "Verify Ownership"}
          </button>
          <button
            type="button"
            className="pg-wallet-verify-switch"
            onClick={() => disconnectCurrentWallet(true)}
            disabled={pending}
          >
            Disconnect / Switch Wallet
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
          <p>Your wallet is now permanently linked to your PEERORBIT ID.</p>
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
        title={sameWallet ? verifiedAddress : "Connect your PEERORBIT wallet"}
      >
        <span className="pg-connection-dot" aria-hidden="true" />
        <span>{sameWallet ? short(verifiedAddress) : "Connect Wallet"}</span>
      </button>
      {message && !verificationOpen && <div className="pg-wallet-control-message" role="alert">{message}</div>}
      {verificationModal && (portalTarget ? createPortal(verificationModal, portalTarget) : verificationModal)}
      {successModal && (portalTarget ? createPortal(successModal, portalTarget) : successModal)}
    </div>
  );
}
