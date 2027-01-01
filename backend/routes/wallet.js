const express = require("express");
const crypto = require("crypto");
const { getAddress, verifyMessage } = require("ethers");
const { pool } = require("../db");
const { requireAuth } = require("../auth");
const { requireVerifiedWallet } = require("../middleware/requireVerifiedWallet");
const blockchain = require("../services/peergoldBlockchain");

const router = express.Router();
const BSC_CHAIN_ID = Number(process.env.PEERGOLD_CHAIN_ID || 97);
const CHALLENGE_TTL_MINUTES = 5;

function normalizeAddress(value) {
  if (typeof value !== "string" || !/^0x[a-fA-F0-9]{40}$/.test(value)) {
    const error = new Error("Enter a valid EVM wallet address.");
    error.status = 400;
    throw error;
  }
  try {
    return getAddress(value).toLowerCase();
  } catch {
    const error = new Error("Wallet address checksum is invalid.");
    error.status = 400;
    throw error;
  }
}

router.use(requireAuth);

// Check whether the authenticated member already has a verified account wallet.
router.get("/status", async (req, res, next) => {
  try {
    const result = await pool.query(
      "SELECT verified_wallet_address FROM members WHERE id=$1 AND status='active'",
      [req.auth.sub]
    );
    if (!result.rowCount) {
      return res.status(404).json({ success: false, message: "Member account not found." });
    }
    const walletAddress = result.rows[0].verified_wallet_address || "";
    return res.json({
      success: true,
      verified: Boolean(walletAddress),
      walletAddress: walletAddress || null
    });
  } catch (error) {
    next(error);
  }
});

// Check an address against the permanent whitelist without creating a challenge.
router.get("/check", async (req, res, next) => {
  try {
    
    const address = normalizeAddress(req.query?.address);
    const owner = await pool.query(
      "SELECT id FROM members WHERE LOWER(verified_wallet_address)=LOWER($1) LIMIT 1",
      [address]
    );
    if (owner.rowCount && owner.rows[0].id !== req.auth.sub) {
      return res.status(409).json({ success: false, code: "WALLET_WHITELISTED_BY_ANOTHER_USER", message: "This wallet is whitelisted with another PEERORBIT user." });
    }
    const member = await pool.query(
      "SELECT verified_wallet_address FROM members WHERE id=$1 AND status='active'",
      [req.auth.sub]
    );
    const linked = member.rows[0]?.verified_wallet_address || "";
    if (linked && linked.toLowerCase() !== address) {
      return res.status(409).json({ success: false, code: "WALLET_NOT_LINKED_TO_ACCOUNT", message: "This wallet address is not linked with your PEERORBIT ID." });
    }
    return res.json({ success: true, available: true, walletAddress: address });
  } catch (error) { next(error); }
});


// Read the member's individual account mapping. Return the cached DB address
// immediately when present so dashboard loads never wait on external RPC calls.
// Pass ?refresh=1 (or call when missing) to re-verify directly from the Factory.
router.get("/contract-account", async (req, res, next) => {
  try {
    const member = await pool.query("SELECT verified_wallet_address,peergold_account_address FROM members WHERE id=$1 AND status='active'", [req.auth.sub]);
    if (!member.rowCount) return res.status(404).json({ success: false, message: "Member account not found." });
    const walletAddress = member.rows[0].verified_wallet_address;
    if (!walletAddress) return res.status(409).json({ success: false, message: "Verify your wallet before creating a smart account." });
    const forceRefresh = req.query?.refresh === "1" || req.query?.refresh === "true";
    const savedAccount = String(member.rows[0].peergold_account_address || "");
    const cfg = blockchain.config();
    if (savedAccount && !forceRefresh) {
      return res.json({ success: true, exists: true, walletAddress, accountAddress: savedAccount,
        factoryAddress: cfg.factoryAddress, tokenAddress: cfg.tokenAddress, chainId: cfg.chainId, cached: true });
    }
    const accountAddress = await blockchain.getAccountForWallet(walletAddress);
    if (accountAddress && savedAccount.toLowerCase() !== accountAddress.toLowerCase()) {
      await pool.query("UPDATE members SET peergold_account_address=$1,updated_at=NOW() WHERE id=$2", [accountAddress, req.auth.sub]);
    } else if (!accountAddress && savedAccount) {
      // The new Factory is authoritative. Clear only the stale convenience mapping;
      // already-submitted batch intents retain their own account snapshot for recovery.
      await pool.query("UPDATE members SET peergold_account_address=NULL,updated_at=NOW() WHERE id=$1 AND peergold_account_address=$2", [req.auth.sub,savedAccount]);
    }
    return res.json({ success: true, exists: Boolean(accountAddress), walletAddress, accountAddress: accountAddress || null,
      factoryAddress: cfg.factoryAddress, tokenAddress: cfg.tokenAddress, chainId: cfg.chainId });
  } catch (error) { next(error); }
});

// Preflight the deployed Factory, individual account, token and admin signer before the UI requests any token approval.
router.post("/contract-account/preflight", requireVerifiedWallet, async (req,res,next) => {
  try {
    const accountAddress=String(req.body?.accountAddress||"").trim();
    if(!/^0x[a-fA-F0-9]{40}$/.test(accountAddress)) return res.status(400).json({success:false,message:"A valid individual PEERORBIT account address is required."});
    const result=await blockchain.validateAccountConfiguration({ownerAddress:req.verifiedWalletAddress,accountAddress});
    return res.json({success:true,...result,message:"Factory, token, account ownership and backend admin signer are consistent."});
  } catch(error) { next(error); }
});

// Store an account only after independently verifying the Factory transaction and event.
router.post("/contract-account/confirm", requireVerifiedWallet, async (req, res, next) => {
  try {
    const txHash = String(req.body?.txHash || "").trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) return res.status(400).json({ success: false, message: "A valid Factory transaction hash is required." });
    const verified = await blockchain.verifyAccountCreation({ walletAddress: req.verifiedWalletAddress, txHash });
    const saved = await pool.query(`UPDATE members SET peergold_account_address=$1,updated_at=NOW()
      WHERE id=$2 AND status='active' AND LOWER(verified_wallet_address)=LOWER($3)
      RETURNING peergold_account_address`, [verified.accountAddress, req.auth.sub, req.verifiedWalletAddress]);
    if (!saved.rowCount) return res.status(409).json({ success: false, message: "The Factory account does not belong to this verified PEERORBIT member." });
    return res.json({ success: true, accountAddress: saved.rows[0].peergold_account_address, txHash, blockNumber: verified.blockNumber, message: "Individual PEERORBIT smart account verified and linked." });
  } catch (error) { next(error); }
});

// Create a short-lived, single-use message challenge. No transaction or gas is involved.
router.post("/nonce", async (req, res, next) => {
  try {
    
    const address = normalizeAddress(req.body?.address);
    const chainId = Number(req.body?.chainId);
    if (chainId !== BSC_CHAIN_ID) {
      return res.status(400).json({ success: false, message: `Only ${BSC_CHAIN_ID === 56 ? 'BNB Smart Chain Mainnet (Chain ID 56)' : 'BNB Testnet (Chain ID 97)'} is enabled.` });
    }

    const member = await pool.query(
      "SELECT id,email,verified_wallet_address FROM members WHERE id=$1 AND status='active'",
      [req.auth.sub]
    );
    if (!member.rowCount) {
      return res.status(403).json({ success: false, message: "Active member account required." });
    }
    const pendingWalletChange = await pool.query(
      `SELECT ticket_code FROM support_tickets
       WHERE member_id=$1 AND category='WALLET_CHANGE'
         AND status='AWAITING_NEW_WALLET_VERIFICATION'
         AND workflow_state='AWAITING_NEW_WALLET_VERIFICATION'
       ORDER BY approved_at DESC LIMIT 1`,
      [req.auth.sub]
    );
    if (pendingWalletChange.rowCount) {
      return res.status(409).json({
        success: false,
        code: "WALLET_CHANGE_VERIFICATION_REQUIRED",
        message: `Your approved wallet replacement (${pendingWalletChange.rows[0].ticket_code}) must be verified from Support Center. Open that ticket and use “Connect & verify approved wallet”.`
      });
    }
    const owner = await pool.query(
      "SELECT id FROM members WHERE LOWER(verified_wallet_address)=LOWER($1) AND id<>$2 LIMIT 1",
      [address, req.auth.sub]
    );
    if (owner.rowCount) {
      return res.status(409).json({ success: false, code: "WALLET_WHITELISTED_BY_ANOTHER_USER", message: "This wallet is whitelisted with another PEERORBIT user." });
    }
    const alreadyLinked = member.rows[0].verified_wallet_address;
    if (alreadyLinked && alreadyLinked.toLowerCase() !== address) {
      return res.status(409).json({ success: false, code: "WALLET_NOT_LINKED_TO_ACCOUNT", message: "This wallet address is not linked with your PEERORBIT ID." });
    }

    const challengeId = crypto.randomUUID();
    const nonce = crypto.randomBytes(24).toString("hex");
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + CHALLENGE_TTL_MINUTES * 60 * 1000);
    const origin = String(req.headers.origin || process.env.APP_ORIGIN || "PEERORBIT").replace(/[\r\n]/g, "");
    const message = [
      "PEERORBIT Wallet Ownership Verification",
      "",
      `Account: ${member.rows[0].id}`,
      `Email: ${member.rows[0].email}`,
      `Wallet: ${address}`,
      `Chain ID: ${BSC_CHAIN_ID}`,
      `Challenge: ${challengeId}`,
      `Nonce: ${nonce}`,
      `Issued At: ${issuedAt.toISOString()}`,
      `Expires At: ${expiresAt.toISOString()}`,
      `Origin: ${origin}`,
      "",
      "Sign this message to prove control of this wallet. This request does not authorize a token transfer or blockchain transaction."
    ].join("\n");

    await pool.query(
      `INSERT INTO wallet_link_challenges
        (id,member_id,wallet_address,chain_id,message,expires_at)
       VALUES($1,$2,$3,$4,$5,$6)`,
      [challengeId, req.auth.sub, address, BSC_CHAIN_ID, message, expiresAt]
    );

    return res.status(201).json({ success: true, challengeId, message, expiresAt });
  } catch (error) {
    next(error);
  }
});

// Verify the signed challenge and permanently bind the account wallet.
router.post("/verify", async (req, res, next) => {
  const challengeId = String(req.body?.challengeId || "");
  const signature = String(req.body?.signature || "");
  let address;
  try {
    
    address = normalizeAddress(req.body?.address);
    if (!/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$/.test(challengeId)) {
      return res.status(400).json({ success: false, message: "Invalid or expired verification challenge. Request a new one." });
    }
    if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) {
      return res.status(400).json({ success: false, message: "Wallet signature is missing or invalid." });
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const pendingWalletChange = await client.query(
        `SELECT ticket_code FROM support_tickets
         WHERE member_id=$1 AND category='WALLET_CHANGE'
           AND status='AWAITING_NEW_WALLET_VERIFICATION'
           AND workflow_state='AWAITING_NEW_WALLET_VERIFICATION'
         ORDER BY approved_at DESC LIMIT 1
         FOR UPDATE`,
        [req.auth.sub]
      );
      if (pendingWalletChange.rowCount) {
        await client.query("ROLLBACK");
        return res.status(409).json({
          success: false,
          code: "WALLET_CHANGE_VERIFICATION_REQUIRED",
          message: `Your approved wallet replacement (${pendingWalletChange.rows[0].ticket_code}) must be completed from Support Center.`
        });
      }
      const found = await client.query(
        `SELECT id,member_id,wallet_address,chain_id,message,expires_at,consumed_at
         FROM wallet_link_challenges
         WHERE id=$1 AND member_id=$2
         FOR UPDATE`,
        [challengeId, req.auth.sub]
      );
      const challenge = found.rows[0];
      if (!challenge || challenge.consumed_at ||
          new Date(challenge.expires_at).getTime() <= Date.now() ||
          challenge.chain_id !== BSC_CHAIN_ID ||
          challenge.wallet_address.toLowerCase() !== address) {
        await client.query("ROLLBACK");
        return res.status(400).json({ success: false, message: "Verification challenge is invalid, expired, or already used. Please try again." });
      }

      let recovered;
      try {
        recovered = verifyMessage(challenge.message, signature).toLowerCase();
      } catch {
        await client.query("ROLLBACK");
        return res.status(400).json({ success: false, message: "Wallet signature could not be verified. Please sign the new message." });
      }
      if (recovered !== address) {
        await client.query("ROLLBACK");
        return res.status(400).json({ success: false, message: "The signature does not match the connected wallet." });
      }

      const updated = await client.query(
        `UPDATE members
         SET verified_wallet_address=$1,
             wallet_address=CASE WHEN COALESCE(wallet_address,'')='' THEN $1 ELSE wallet_address END,
             updated_at=NOW()
         WHERE id=$2
           AND status='active'
           AND (verified_wallet_address IS NULL OR LOWER(verified_wallet_address)=LOWER($1))
         RETURNING verified_wallet_address`,
        [address, req.auth.sub]
      );
      if (!updated.rowCount) {
        await client.query("ROLLBACK");
        return res.status(409).json({ success: false, code: "WALLET_NOT_LINKED_TO_ACCOUNT", message: "This wallet address is not linked with your PEERORBIT ID. Your account already has a different permanently linked wallet." });
      }

      await client.query(
        "UPDATE wallet_link_challenges SET consumed_at=NOW() WHERE id=$1",
        [challengeId]
      );
      await client.query("COMMIT");

      return res.json({
        success: true,
        verified: true,
        walletAddress: updated.rows[0].verified_wallet_address,
        message: "Wallet ownership verified and permanently linked to your PEERORBIT account."
      });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      if (error.code === "23505") {
        return res.status(409).json({ success: false, code: "WALLET_WHITELISTED_BY_ANOTHER_USER", message: "This wallet is whitelisted with another PEERORBIT user." });
      }
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    next(error);
  }
});

module.exports = router;
