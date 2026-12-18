const { pool, ensureSchema } = require("../db");
const { verifyWalletSessionToken } = require("../auth");

async function requireVerifiedWallet(req, res, next) {
  try {
    await ensureSchema();
    const result = await pool.query(
      "SELECT verified_wallet_address FROM members WHERE id=$1 AND status='active'",
      [req.auth.sub]
    );
    if (!result.rowCount) {
      return res.status(403).json({ success: false, code: "ACCOUNT_UNAVAILABLE", message: "Active member account required." });
    }
    const walletAddress = result.rows[0].verified_wallet_address;
    if (!walletAddress) {
      return res.status(403).json({ success: false, code: "WALLET_VERIFICATION_REQUIRED", message: "Link and verify a wallet before performing member transactions." });
    }

    const connectedAddress = String(req.headers["x-connected-wallet"] || "").trim();
    if (!connectedAddress || connectedAddress.toLowerCase() !== String(walletAddress).toLowerCase()) {
      return res.status(403).json({ success: false, code: "WALLET_NOT_LINKED_TO_ACCOUNT", message: "This wallet address is not linked with your PEERGOLD ID. Connect your whitelisted wallet." });
    }

    const walletToken = String(req.headers["x-wallet-session"] || "").trim();
    if (!walletToken) {
      return res.status(403).json({ success: false, code: "WALLET_AUTHORIZATION_REQUIRED", message: "Sign a wallet authorization message to continue with transactions." });
    }
    let walletSession;
    try { walletSession = verifyWalletSessionToken(walletToken); }
    catch {
      return res.status(403).json({ success: false, code: "WALLET_AUTHORIZATION_EXPIRED", message: "Wallet authorization expired. Reconnect and verify ownership to continue." });
    }
    if (walletSession.sub !== req.auth.sub || String(walletSession.walletAddress).toLowerCase() !== String(walletAddress).toLowerCase()) {
      return res.status(403).json({ success: false, code: "WALLET_NOT_LINKED_TO_ACCOUNT", message: "This wallet address is not linked with your PEERGOLD ID." });
    }
    req.verifiedWalletAddress = walletAddress;
    req.walletSession = walletSession;
    return next();
  } catch (error) { return next(error); }
}

module.exports = { requireVerifiedWallet };
