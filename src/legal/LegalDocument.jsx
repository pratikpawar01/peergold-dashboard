import React from "react";
import "./LegalDocument.css";

const TERMS_SECTIONS = [
  {
    num: "01",
    title: "Acceptance of Terms",
    points: [
      { label: "Binding Agreement", text: "By creating an account, connecting a Web3 wallet, purchasing or using a PIN, or clicking \"Create Account\", you confirm that you have read, understood, and unconditionally accepted these Terms & Conditions, our Privacy Policy, and all platform rules." },
      { label: "Disagreement", text: "If you do not agree with any part of these Terms, you must immediately stop using PeerOrbit." }
    ]
  },
  {
    num: "02",
    title: "Eligibility (18+ Only & Legal Capacity)",
    points: [
      { label: "Minimum Age", text: "You must be at least 18 years of age (or the legal age of majority in your jurisdiction, whichever is higher) and legally capable of entering into a binding agreement." },
      { label: "Minor / False Accounts", text: "Accounts registered by minors or using false identity details will be permanently blocked without notice or refund." }
    ]
  },
  {
    num: "03",
    title: "Pure Peer-to-Peer (P2P) Platform — No Fund Custody",
    points: [
      { label: "Software Coordination Only", text: "PeerOrbit is strictly a software coordination interface for peer-to-peer (P2P) community help (PH/GH) interactions." },
      { label: "Zero Custody of PH/GH Funds", text: "PeerOrbit does not collect, pool, hold, custody, or manage user PH or GH funds. All PH/GH transfers happen directly wallet-to-wallet between independent users on the public blockchain (BEP-20 USDT)." },
      { label: "No Fiduciary Role", text: "PeerOrbit is not a bank, exchange, chit fund, investment company, trustee, or financial advisor." }
    ]
  },
  {
    num: "04",
    title: "Tax Rules, Government Reporting & User's Sole Liability",
    points: [
      { label: "Your Earnings, Your Tax Duty", text: "If you receive any USDT or Virtual Digital Assets (VDA) through GH payouts, Level Income, Working Income, or any other platform activity, you alone are 100% responsible for declaring those earnings to your government and tax authorities." },
      { label: "30% Flat VDA Tax (Section 115BBH, Income Tax Act)", text: "For Indian residents/taxpayers, any profit or gain from Virtual Digital Assets (crypto/USDT) is subject to a flat 30% tax (plus applicable surcharge and 4% health & education cess), with no deductions allowed except cost of acquisition and no loss set-off." },
      { label: "1% TDS & Other Income Rules", text: "1% TDS (Section 194S) applies on crypto/VDA transfers above statutory limits, including P2P transfers. Receipts without consideration above statutory limits may also be taxable under Section 56(2)(x)." },
      { label: "No Tax Withholding by PeerOrbit", text: "Because PH/GH transfers are direct wallet-to-wallet P2P transactions and PeerOrbit does not custody user funds, PeerOrbit does not calculate, deduct, or file taxes on your behalf. You must maintain your own transaction hashes/records and pay all applicable taxes directly to the government." },
      { label: "Jurisdiction Compliance", text: "You are solely responsible for ensuring that holding/transferring crypto and using PeerOrbit is legal under your local, state, and national laws (including FEMA, PMLA, and local regulations)." }
    ]
  },
  {
    num: "05",
    title: "Function-Specific Rules & Legal Terms",
    subBlocks: [
      {
        title: "A. PIN Shop, PIN Wallet & P2P PIN Transfers",
        points: [
          { label: "Utility / Access Fee Only", text: "Purchasing a PIN is a voluntary platform access and transaction-coordination fee paid with your explicit consent to cover system infrastructure and anti-spam controls. It is not an investment, deposit, or savings product." },
          { label: "Strictly Non-Refundable", text: "Once purchased, transferred, allocated to a PH, or burned, PINs and PIN fees are 100% non-refundable under all circumstances." },
          { label: "P2P PIN Transfers", text: "Any PIN transferred to another user's UID is final and irreversible; PeerOrbit is not responsible for off-platform deals or disputes between users." }
        ]
      },
      {
        title: "B. PH Requests, Daily Commitments & Upgrades",
        points: [
          { label: "Fixed Commitment & Upgrades", text: "Once you set a daily PH commitment, it is locked as your minimum daily requirement and can only be increased (upgraded). Each upgrade creates an independent 7-streak qualification group." },
          { label: "Strict IST Timers", text: "All daily cycles, regular windows, grace periods, and cutoffs run strictly on Server IST (Indian Standard Time) — never your local device clock." },
          { label: "Expiry & PIN Burn", text: "If a PH request is not paid on-chain within its allowed regular/grace window, it expires automatically and the allocated PIN is permanently burned with no refund." }
        ]
      },
      {
        title: "C. Streak Restoration (1st & 2nd Restore)",
        points: [
          { label: "Voluntary Recovery Fee", text: "If you miss a cycle, you may optionally use the available restoration attempts (1st restore: 5 USDT; 2nd restore: 10 USDT) within the active restoration window (frozen daily from 11:00 PM to 12:00 AM IST)." },
          { label: "Permanent Reset on Miss", text: "Restoration fees are non-refundable service fees. Missing the restoration window or exhausting restoration attempts results in permanent streak reset, loss of streak progress, and lapsing of unreceived GH." }
        ]
      },
      {
        title: "D. GH Requests, 7th Streak Rule & Auto-Matching / Link Swap",
        points: [
          { label: "7th Streak Qualification", text: "GH eligibility for a PH cycle unlocks only after completing 7 successful streaks for that qualification group (released in scheduled installments per system rules)." },
          { label: "No Guaranteed Matching Time", text: "PeerOrbit uses automated matching and link-swap queues, but does not guarantee when a GH link will be matched or paid by another peer." },
          { label: "Fake Proofs & Disputes", text: "Submitting fake payment slips or fake transaction hashes results in immediate permanent account blocking." }
        ]
      },
      {
        title: "E. Level Income & Working Income GH",
        points: [
          { label: "Qualification Required", text: "Level Income (Levels 1–10) unlocks strictly based on your active qualified directs and active account status." },
          { label: "Withdrawal & Blocked Accounts", text: "Working/Level Income can only be requested as GH in multiples of 20 USDT. If an account is blocked for rule violations, fraud, or non-compliance, all pending incomes and GH eligibility are frozen/forfeited." }
        ]
      },
      {
        title: "F. Wallet Whitelisting, Ownership Signing & Wallet Change",
        points: [
          { label: "1 Wallet = 1 User", text: "Each BEP-20 wallet address can only be whitelisted to one PeerOrbit account after cryptographic ownership signature verification." },
          { label: "Security & Replacement", text: "You are solely responsible for your private keys, seed phrase, email, and OTPs. Changing a whitelisted wallet requires submitting a valid support ticket and passing admin verification." }
        ]
      },
      {
        title: "G. Telegram Bot & On-Screen Notifications",
        points: [
          { label: "Informational Only", text: "Telegram alerts and on-screen popups are provided as a convenience only. Delivery delays do not extend any IST deadline; you remain solely responsible for checking your dashboard on time." }
        ]
      }
    ]
  },
  {
    num: "06",
    title: "No Guaranteed Returns & Self-Risk Acknowledgment",
    points: [
      { label: "Zero Guarantees", text: "PeerOrbit makes no guarantee of profit, fixed return, or passive income. Participation is strictly voluntary and 100% at your own financial risk. Never commit funds you cannot afford to lose." },
      { label: "No Financial Advice", text: "Nothing on the website, dashboard, Telegram bot, or banners constitutes financial, investment, legal, or tax advice." }
    ]
  },
  {
    num: "07",
    title: "Blockchain & Transaction Irreversibility",
    points: [
      { label: "Permanent On-Chain Transfers", text: "Once you approve a USDT transfer in your wallet, it is permanent and irreversible on the blockchain. Sending funds to a wrong address, wrong network, or wrong amount is solely your loss." },
      { label: "Network Fees", text: "Gas fees (BNB), RPC delays, or wallet app errors are outside PeerOrbit's control." }
    ]
  },
  {
    num: "08",
    title: "Limitation of Liability & Indemnification",
    points: [
      { label: "As-Is Service", text: "PeerOrbit is provided \"AS IS\" and \"AS AVAILABLE\" without warranties of uninterrupted uptime or error-free operation." },
      { label: "No Liability", text: "To the fullest extent permitted by law, PeerOrbit, its founders, developers, and admins shall not be liable for any financial loss, missed streak, burned PIN, expired link, tax penalty, or regulatory action arising from your use of the platform." },
      { label: "Indemnification", text: "You agree to indemnify and hold harmless PeerOrbit and its operators against any claims, losses, tax demands, or legal proceedings resulting from your actions, your failure to pay taxes, or your violation of these Terms or applicable law." }
    ]
  },
  {
    num: "09",
    title: "Modifications & Enforcement",
    points: [
      { label: "Updates", text: "PeerOrbit may update these Terms or platform rules at any time; continued use after updates means you accept the revised Terms." },
      { label: "Account Suspension", text: "PeerOrbit reserves the right to freeze, suspend, or permanently terminate any account that violates these Terms or poses legal or security risk." }
    ]
  }
];

const PRIVACY_SECTIONS = [
  {
    num: "01",
    title: "Information We Collect",
    points: [
      { label: "Account & Profile Details", text: "Full name, email address, unique User ID (e.g., ORB...), referral/sponsor code, and account status." },
      { label: "Verification & Security Data", text: "Hashed passwords, email OTP verification records, CAPTCHA verification checks, and login/session tokens." },
      { label: "Web3 Wallet & Blockchain Data", text: "Your connected BEP-20 wallet address, cryptographic ownership signature (used only to prove wallet ownership), and public on-chain transaction hashes for PIN purchases, PH payments, GH receipts, and streak restorations." },
      { label: "Platform Activity Records", text: "PIN inventory and transfers, daily PH commitments, streak/grace/restoration logs, GH matching history, and Level/Working Income ledger entries." },
      { label: "Support & Optional Telegram Data", text: "Support tickets, uploaded payment proof/slips (if submitted), and your Telegram User ID/username only if you choose to link your account with the PeerOrbit Telegram Bot." },
      { label: "Technical & Anti-Fraud Logs", text: "Basic IP address, device/browser type, and security audit logs used to prevent bots, spam, and unauthorized access." }
    ]
  },
  {
    num: "02",
    title: "Information We NEVER Collect",
    points: [
      { label: "No Private Keys or Seed Phrases", text: "PeerOrbit never asks for, collects, or stores your wallet private keys, 12/24-word seed phrases, or wallet passwords." },
      { label: "No Banking or Government IDs in App", text: "We do not collect bank account numbers, credit/debit card details, or Aadhaar/PAN numbers inside the application." }
    ]
  },
  {
    num: "03",
    title: "How We Use Your Data",
    points: [
      { label: "Core Operations", text: "To create and secure your account, verify email OTPs, verify wallet ownership, and prevent duplicate wallet linking across multiple accounts." },
      { label: "P2P Matching & Verification", text: "To match PH/GH requests, verify on-chain BEP-20 USDT transactions, and update your streaks, PINs, GH, and Level Income." },
      { label: "Notifications & Security", text: "To deliver dashboard/Telegram service alerts and detect fraud, fake transaction hashes, abuse, or Terms violations." }
    ]
  },
  {
    num: "04",
    title: "How Your Information Is Shared",
    points: [
      { label: "With Matched P2P Peers", text: "When you are matched in a PH/GH link, your User ID, display name, and connected BEP-20 wallet address are shown to the matched peer so they can send or verify the P2P transfer." },
      { label: "Public Blockchain", text: "On-chain USDT transactions and wallet addresses are permanently visible on public blockchain explorers (such as BscScan) by nature of Web3." },
      { label: "Infrastructure Providers", text: "We use trusted hosting, database, email/OTP, blockchain RPC, and Telegram API providers solely to run the platform." },
      { label: "Legal Requests & Zero Data Selling", text: "PeerOrbit never sells or rents your personal data to advertisers. We only disclose data if legally required by a valid court order or government authority." }
    ]
  },
  {
    num: "05",
    title: "Cookies & Local Storage",
    points: [
      { label: "Essential Storage Only", text: "We use browser storage (localStorage / sessionStorage) to keep you signed in, recover in-progress transactions across refreshes, and sync server IST timers. We do not use invasive third-party ad-tracking cookies." }
    ]
  },
  {
    num: "06",
    title: "Data Retention",
    points: [
      { label: "Audit Integrity", text: "Account, PIN ledger, PH/GH matching, streak history, and income records are retained as long as your account exists and as needed for dispute resolution, security, and legal compliance." },
      { label: "Immutable Blockchain", text: "On-chain transaction records cannot be modified or deleted once confirmed on the blockchain." }
    ]
  },
  {
    num: "07",
    title: "Data Security",
    points: [
      { label: "Technical Safeguards", text: "Passwords are hashed, sessions use signed tokens, wallet ownership uses cryptographic signatures, and admin actions are access-controlled and logged. You remain responsible for protecting your email, OTPs, and Web3 wallet." }
    ]
  },
  {
    num: "08",
    title: "Children's Privacy (18+ Only)",
    points: [
      { label: "Adults Only", text: "PeerOrbit is strictly for users 18 years and older. We do not knowingly collect data from minors; any minor's account will be blocked and removed." }
    ]
  },
  {
    num: "09",
    title: "Your Rights & Contact",
    points: [
      { label: "Dashboard & Support", text: "You can inspect your profile, wallet address, PINs, PH/GH history, and income records in your dashboard, and contact the PeerOrbit team via the in-app Support Center for wallet changes or privacy inquiries." }
    ]
  },
  {
    num: "10",
    title: "Updates to This Privacy Policy",
    points: [
      { label: "Policy Revisions", text: "We may update this Privacy Policy from time to time. Continued use of PeerOrbit after updates constitutes your acceptance of the revised Privacy Policy." }
    ]
  }
];

function LegalSections({ type }) {
  const sections = type === "privacy" ? PRIVACY_SECTIONS : TERMS_SECTIONS;
  return (
    <div className="pg-legal-card">
      {sections.map((sec) => (
        <section className="pg-legal-section" key={sec.num}>
          <div className="pg-legal-section-head">
            <span className="pg-legal-num">{sec.num}</span>
            <h3>{sec.title}</h3>
          </div>
          {Array.isArray(sec.points) && (
            <ul className="pg-legal-list">
              {sec.points.map((pt, i) => (
                <li key={i}>
                  <strong>{pt.label}:</strong> {pt.text}
                </li>
              ))}
            </ul>
          )}
          {Array.isArray(sec.subBlocks) && (
            <div className="pg-legal-subgrid">
              {sec.subBlocks.map((sub, sIdx) => (
                <div className="pg-legal-subblock" key={sIdx}>
                  <h4>{sub.title}</h4>
                  <ul className="pg-legal-list">
                    {sub.points.map((pt, pIdx) => (
                      <li key={pIdx}>
                        <strong>{pt.label}:</strong> {pt.text}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

export function LegalDocumentPage({ type = "terms" }) {
  const isPrivacy = type === "privacy";
  return (
    <div className="pg-legal-page">
      <div className="pg-legal-hero">
        <div className="pg-legal-hero-top">
          <span className="pg-legal-kicker">
            {isPrivacy ? "PRIVACY & DATA PROTECTION" : "PLATFORM RULES & LEGAL TERMS"}
          </span>
          <span className="pg-legal-updated">Last updated: Dec 2026</span>
        </div>
        <h1>{isPrivacy ? "PeerOrbit Privacy Policy" : "PeerOrbit Terms & Conditions"}</h1>
        <p>
          {isPrivacy
            ? "How PeerOrbit collects, uses, protects, and handles your account, Web3 wallet, and P2P activity data."
            : "Important legal terms, pure P2P structure, 18+ eligibility, tax responsibilities, and automated streak/PH/GH rules."}
        </p>
      </div>
      <LegalSections type={type} />
    </div>
  );
}

export function LegalDocumentModal({ type, onClose, onSwitch }) {
  if (!type) return null;
  const isPrivacy = type === "privacy";
  return (
    <div className="pg-legal-modal-backdrop" role="dialog" aria-modal="true" aria-label={isPrivacy ? "Privacy Policy" : "Terms & Conditions"} onClick={onClose}>
      <div className="pg-legal-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pg-legal-modal-head">
          <div className="pg-legal-modal-tabs">
            <button
              type="button"
              className={`pg-legal-tab-btn${!isPrivacy ? " is-active" : ""}`}
              onClick={() => onSwitch("terms")}
            >
              Terms &amp; Conditions
            </button>
            <button
              type="button"
              className={`pg-legal-tab-btn${isPrivacy ? " is-active" : ""}`}
              onClick={() => onSwitch("privacy")}
            >
              Privacy Policy
            </button>
          </div>
          <button type="button" className="pg-legal-close-btn" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>
        <div className="pg-legal-modal-body">
          <LegalDocumentPage type={type} />
        </div>
        <div className="pg-legal-modal-foot">
          <button type="button" className="pg-legal-accept-btn" onClick={onClose}>
            Done Reading
          </button>
        </div>
      </div>
    </div>
  );
}
