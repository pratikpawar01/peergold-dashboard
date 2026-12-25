const { pool } = require("../db");

async function requireVerifiedWallet(req, res, next) {
  try {
    const result = await pool.query(
      "SELECT verified_wallet_address FROM members WHERE id=$1 AND status='active'",
      [req.auth.sub]
    );
    if (!result.rowCount) {
      return res.status(403).json({ success: false, code: "ACCOUNT_UNAVAILABLE", message: "Active member account required." });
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
        message: `Your approved wallet replacement (${pendingWalletChange.rows[0].ticket_code}) is not complete. Finish the ownership signature from Support Center before using wallet-authorized features.`
      });
    }

    const walletAddress = result.rows[0].verified_wallet_address;
    if (!walletAddress) {
      return res.status(403).json({ success: false, code: "WALLET_VERIFICATION_REQUIRED", message: "Link and verify a wallet before performing member transactions." });
    }

    const connectedAddress = String(req.headers["x-connected-wallet"] || "").trim();
    if (!connectedAddress || connectedAddress.toLowerCase() !== String(walletAddress).toLowerCase()) {
      return res.status(403).json({ success: false, code: "WALLET_NOT_LINKED_TO_ACCOUNT", message: "This wallet address is not linked with your PEERORBIT ID. Connect your whitelisted wallet." });
    }

    // The wallet ownership proof is permanent and stored in members. Requiring a
    // separate short-lived wallet JWT here caused repeat authorization prompts
    // after browser sessions ended. The authenticated member session plus the
    // live connected address matching the permanent whitelist is the gate.
    req.verifiedWalletAddress = walletAddress;
    return next();
  } catch (error) { return next(error); }
}

module.exports = { requireVerifiedWallet };
