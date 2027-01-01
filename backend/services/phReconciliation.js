const { keccak256, toUtf8Bytes } = require("ethers");
const { pool } = require("../db");
const blockchain = require("./peergoldBlockchain");
const { recordCompletedPhIncome } = require("./commissionEngine");
const { recordVerifiedPH } = require("./phStreakEngine");

async function autoCompleteGhForPh(client, { phId, txHash, verifiedRecipients = [], blockNumber = null }) {
  const normalizedTx = String(txHash || "").trim();
  if (!/^0x[a-fA-F0-9]{64}$/.test(normalizedTx)) return [];
  const recipientSet = new Set(
    verifiedRecipients
      .map((addr) => String(addr || "").trim().toLowerCase())
      .filter((addr) => /^0x[a-f0-9]{40}$/.test(addr))
  );
  if (!recipientSet.size) return [];

  const candidates = await client.query(`
    SELECT g.id, g.requested_amount, g.unmatched_balance,
           COALESCE(NULLIF(m.verified_wallet_address,''), NULLIF(g.wallet_address,''), NULLIF(m.wallet_address,''), sw.wallet_address, '') AS receiver_wallet
    FROM gh_requests g
    LEFT JOIN members m ON m.id = g.member_id
    LEFT JOIN system_wallet_profiles sw ON sw.id = g.system_wallet_profile_id
    WHERE g.id IN (
      SELECT l.gh_id
      FROM help_links l
      WHERE l.ph_id = $1::varchar(80)
        AND l.status = 'CONFIRMED'
    )
      AND g.status NOT IN ('COMPLETED', 'CANCELLED')
    FOR UPDATE OF g
  `, [phId]);

  const completed = [];
  for (const gh of candidates.rows) {
    if (Number(gh.unmatched_balance || 0) > 0.000001) continue;
    const receiverWallet = String(gh.receiver_wallet || "").trim().toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(receiverWallet) || !recipientSet.has(receiverWallet)) continue;

    const linkCheck = await client.query(`
      SELECT COUNT(*)::int AS total_links,
             COUNT(*) FILTER (WHERE l.status = 'CONFIRMED')::int AS confirmed_links,
             COALESCE(SUM(l.amount) FILTER (WHERE l.status = 'CONFIRMED'), 0)::numeric AS confirmed_amount
      FROM help_links l
      WHERE l.gh_id = $1::varchar(80)
        AND l.status IN ('PENDING', 'SLIP_UPLOADED', 'CONFIRMED')
    `, [gh.id]);
    const stats = linkCheck.rows[0] || {};
    if (Number(stats.total_links || 0) < 1 || Number(stats.confirmed_links || 0) !== Number(stats.total_links || 0)) continue;
    if (Number(stats.confirmed_amount || 0) + 0.000001 < Number(gh.requested_amount || 0)) continue;

    const updated = await client.query(`
      UPDATE gh_requests
      SET status = 'COMPLETED',
          metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
            'practiceMode', false,
            'autoConfirmedOnChain', true,
            'receiverConfirmedAt', NOW(),
            'transactionHash', $2::text,
            'verifiedBlockNumber', $3::bigint,
            'verifiedRecipientWallet', $4::text
          )
      WHERE id = $1::varchar(80) AND status NOT IN ('COMPLETED', 'CANCELLED')
      RETURNING id
    `, [gh.id, normalizedTx, blockNumber === null ? null : Number(blockNumber), receiverWallet]);

    if (updated.rowCount) {
      await client.query(`
        INSERT INTO link_swap_logs(actor_email, action, link_id, details)
        SELECT 'system-reconcile', 'AUTO_GH_COMPLETED_ONCHAIN', l.id,
               jsonb_build_object('phId', $1::varchar(80), 'ghId', $2::varchar(80), 'txHash', $3::text,
                                  'blockNumber', $4::bigint, 'recipientWallet', $5::text, 'amount', l.amount)
        FROM help_links l
        WHERE l.ph_id = $1::varchar(80) AND l.gh_id = $2::varchar(80) AND l.status = 'CONFIRMED'
        LIMIT 1
      `, [phId, gh.id, normalizedTx, blockNumber === null ? null : Number(blockNumber), receiverWallet]);
      completed.push(gh.id);
    }
  }
  return completed;
}

async function finalizeReconciledPh(client, { ph, txHash, verifiedRecipients, blockNumber, blockTimestamp, actor, batchId = null, phRequestIds = null }) {
  const activeChainId = Number(process.env.PEERGOLD_CHAIN_ID || 97);
  const sent = await client.query(`
    UPDATE ph_requests
    SET payment_sent_at = NOW(),
        status = 'Completed',
        payment_tx_hash = $2,
        payment_batch_intent_id = NULL,
        metadata = metadata || jsonb_build_object(
          'blockchainMode', true,
          'practiceMode', false,
          'paymentSubmittedByMember', true,
          'reconciledAutomatically', true,
          'verifiedChainId', $4::int,
          'verifiedBlockNumber', $3::bigint
        )
    WHERE id = $1::varchar(80) AND payment_sent_at IS NULL
    RETURNING payment_sent_at, amount
  `, [ph.id, txHash, blockNumber, activeChainId]);
  if (!sent.rowCount) return false;

  await client.query(
    `UPDATE help_links SET status='CONFIRMED', updated_at=NOW() WHERE ph_id=$1::varchar(80) AND status IN ('PENDING','SLIP_UPLOADED')`,
    [ph.id]
  );
  await autoCompleteGhForPh(client, { phId: ph.id, txHash, verifiedRecipients, blockNumber });
  await client.query(`
    INSERT INTO link_swap_logs(actor_email, action, link_id, details)
    SELECT $1::varchar(254), 'ONCHAIN_PH_RECONCILED', l.id,
           jsonb_build_object('phId', $2::varchar(80), 'txHash', $3::text, 'chainId', $6::int, 'amount', $4::numeric, 'batchId', $5::text)
    FROM help_links l
    WHERE l.ph_id = $2::varchar(80) AND l.status = 'CONFIRMED'
  `, [actor, ph.id, txHash, Number(sent.rows[0].amount || 20), batchId, activeChainId]);

  await recordCompletedPhIncome(client, {
    phId: ph.id,
    memberId: ph.member_id,
    phAmount: sent.rows[0].amount,
    memberName: ph.member_name || ""
  });

  const pinId = String(ph.metadata?.pinId || "").trim();
  if (pinId) {
    await client.query(
      `UPDATE pin_purchases SET status='CONSUMED' WHERE id=$1::varchar(80) AND member_id=$2::uuid AND status='REQUESTED'`,
      [pinId, ph.member_id]
    );
    await client.query(`
      INSERT INTO pin_wallet_ledger(pin_id, member_id, event_type, reference_id)
      SELECT $1::varchar(80), $2::uuid, 'USED', $3::varchar(80)
      WHERE NOT EXISTS (
        SELECT 1 FROM pin_wallet_ledger WHERE pin_id=$1::varchar(80) AND event_type='USED' AND reference_id=$3::varchar(80)
      )
    `, [pinId, ph.member_id, ph.id]);
  }

  await recordVerifiedPH(client, { ph, memberId: ph.member_id, transactionHash: txHash, verifiedAt: blockTimestamp });
  await client.query(
    `UPDATE ph_payment_tx_claims SET status='CONFIRMED', block_number=$2::bigint, confirmed_at=NOW()
     WHERE LOWER(transaction_hash)=LOWER($1) AND member_id=$3::uuid`,
    [txHash, blockNumber, ph.member_id]
  );
  if (batchId && Array.isArray(phRequestIds)) {
    await client.query(
      `UPDATE ph_payment_batch_intents SET status='CONFIRMED', transaction_hash=$2, confirmed_at=NOW(), block_number=$3::bigint
       WHERE id=$1 AND member_id=$4::uuid`,
      [batchId, txHash, blockNumber, ph.member_id]
    );
  }
  return true;
}

// Reconciles stuck PH requests that already have a submitted payment_tx_hash
// but have not yet flipped to Completed (payment_sent_at IS NULL).
async function reconcilePendingPhTransactions({ limit = 20, memberId = null, actor = "system-reconcile" } = {}) {
  const safeLimit = Math.max(1, Math.min(50, Math.floor(Number(limit) || 20)));
  const params = [safeLimit];
  let whereMember = "";
  if (memberId) {
    params.push(memberId);
    whereMember = `AND p.member_id = $2::uuid`;
  }
  const pendingRes = await pool.query(`
    SELECT p.id, p.member_id, p.member_name, p.amount, p.status, p.metadata, p.created_at,
           p.ph_payment_deadline_at, p.payment_tx_hash, p.payment_batch_intent_id,
           m.verified_wallet_address, m.peergold_account_address
    FROM ph_requests p
    JOIN members m ON m.id = p.member_id
    WHERE p.payment_tx_hash IS NOT NULL
      AND p.payment_sent_at IS NULL
      ${whereMember}
    ORDER BY p.created_at ASC
    LIMIT $1
  `, params);

  const summary = { checked: pendingRes.rowCount, completed: 0, reverted: 0, stillPending: 0, errors: [] };
  if (!pendingRes.rowCount) return summary;

  const provider = blockchain.getProvider();
  const seenBatches = new Set();

  for (const row of pendingRes.rows) {
    const txHash = String(row.payment_tx_hash || "").trim();
    if (!/^0x[a-fA-F0-9]{64}$/.test(txHash)) {
      summary.errors.push({ phId: row.id, error: "Invalid stored transaction hash." });
      continue;
    }

    try {
      // Check raw receipt first so pending/reverted hashes exit cleanly in 1 RPC call.
      const receipt = await provider.getTransactionReceipt(txHash);
      if (!receipt) {
        summary.stillPending++;
        continue;
      }

      // Case 1: Transaction reverted on-chain -> safely release hold so user can retry.
      if (Number(receipt.status) === 0) {
        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          if (row.payment_batch_intent_id) {
            await client.query(
              `UPDATE ph_requests SET payment_tx_hash=NULL, payment_batch_intent_id=NULL
               WHERE payment_batch_intent_id=$1 AND payment_sent_at IS NULL AND LOWER(payment_tx_hash)=LOWER($2)`,
              [row.payment_batch_intent_id, txHash]
            );
            await client.query(
              `UPDATE ph_payment_batch_intents SET status='FAILED' WHERE id=$1 AND status<>'CONFIRMED'`,
              [row.payment_batch_intent_id]
            );
          } else {
            await client.query(
              `UPDATE ph_requests SET payment_tx_hash=NULL WHERE id=$1::varchar(80) AND payment_sent_at IS NULL AND LOWER(payment_tx_hash)=LOWER($2)`,
              [row.id, txHash]
            );
          }
          await client.query(
            `DELETE FROM ph_payment_tx_claims WHERE LOWER(transaction_hash)=LOWER($1) AND status='SUBMITTED'`,
            [txHash]
          );
          await client.query("COMMIT");
          summary.reverted++;
        } catch (err) {
          await client.query("ROLLBACK").catch(() => {});
          summary.errors.push({ phId: row.id, error: err.message });
        } finally {
          client.release();
        }
        continue;
      }

      // Case 2: Batch transaction succeeded on-chain.
      if (row.payment_batch_intent_id) {
        if (seenBatches.has(row.payment_batch_intent_id)) continue;
        seenBatches.add(row.payment_batch_intent_id);
        const intentRes = await pool.query(`SELECT * FROM ph_payment_batch_intents WHERE id=$1`, [row.payment_batch_intent_id]);
        const intent = intentRes.rows[0];
        if (!intent || intent.status === "CONFIRMED") continue;
        const savedInstructions = Array.isArray(intent.instructions) ? intent.instructions : [];
        const phRequestIds = Array.isArray(intent.request_ids)
          ? intent.request_ids
          : (Array.isArray(intent.ph_request_ids) ? intent.ph_request_ids : []);
        const verified = await blockchain.verifyBatchPHTransaction({
          txHash,
          accountAddress: intent.account_address || row.peergold_account_address,
          ownerAddress: intent.owner_address || row.verified_wallet_address,
          instructions: savedInstructions.map((s) => ({
            phRequestId: s.phRequestId,
            phRequestBytes32: s.phRequestBytes32,
            recipientA: s.recipientA,
            recipientB: s.recipientB
          })),
          tokenAddress: savedInstructions[0]?.tokenAddress || undefined
        });

        const client = await pool.connect();
        try {
          await client.query("BEGIN");
          const lockedPhs = await client.query(
            `SELECT id, member_id, member_name, amount, status, metadata, created_at, ph_payment_deadline_at
             FROM ph_requests WHERE id = ANY($1::varchar(80)[]) AND payment_sent_at IS NULL FOR UPDATE SKIP LOCKED`,
            [phRequestIds]
          );
          for (const ph of lockedPhs.rows) {
            const inst = savedInstructions.find((s) => s.phRequestId === ph.id);
            const done = await finalizeReconciledPh(client, {
              ph,
              txHash: verified.transactionHash,
              verifiedRecipients: inst ? [inst.recipientA, inst.recipientB] : [],
              blockNumber: verified.blockNumber,
              blockTimestamp: verified.blockTimestamp,
              actor,
              batchId: intent.id,
              phRequestIds
            });
            if (done) summary.completed++;
          }
          await client.query("COMMIT");
        } catch (err) {
          await client.query("ROLLBACK").catch(() => {});
          summary.errors.push({ phId: row.id, batchId: intent.id, error: err.message });
        } finally {
          client.release();
        }
        continue;
      }

      // Case 3: Single PH transaction succeeded on-chain.
      const ownerAddress = row.verified_wallet_address;
      const accountAddress = row.metadata?.paymentAccountAddress || row.peergold_account_address;
      if (!ownerAddress || !accountAddress) {
        summary.errors.push({ phId: row.id, error: "Missing verified wallet or smart account address." });
        continue;
      }
      const linksRes = await pool.query(`
        SELECT l.amount,
               COALESCE(NULLIF(m.verified_wallet_address,''), NULLIF(m.wallet_address,''), NULLIF(g.wallet_address,''), sw.wallet_address, '') AS recipient_wallet
        FROM help_links l
        LEFT JOIN gh_requests g ON g.id = l.gh_id
        LEFT JOIN members m ON m.id = l.receiver_id
        LEFT JOIN system_wallet_profiles sw ON sw.id = l.system_wallet_profile_id
        WHERE l.ph_id = $1::varchar(80)
          AND l.status IN ('PENDING','SLIP_UPLOADED','CONFIRMED')
          AND COALESCE(g.status,'OPEN') <> 'CANCELLED'
        ORDER BY l.created_at ASC, l.id ASC
      `, [row.id]);
      const activeLinks = linksRes.rows.filter((l) => Number(l.amount) > 0);
      let recipientA, recipientB;
      if (activeLinks.length === 1 && Math.abs(Number(activeLinks[0].amount) - 20) < 0.000001) {
        recipientA = recipientB = activeLinks[0].recipient_wallet;
      } else if (activeLinks.length === 2 && activeLinks.every((l) => Math.abs(Number(l.amount) - 10) < 0.000001)) {
        recipientA = activeLinks[0].recipient_wallet;
        recipientB = activeLinks[1].recipient_wallet;
      } else {
        summary.errors.push({ phId: row.id, error: "GH link assignment no longer matches a 20 USDT split." });
        continue;
      }

      const phRequestBytes32 = keccak256(toUtf8Bytes(String(row.id)));
      const verified = await blockchain.verifyPHTransaction({
        txHash,
        accountAddress,
        ownerAddress,
        phRequestBytes32,
        recipientA,
        recipientB
      });

      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const locked = await client.query(
          `SELECT id, member_id, member_name, amount, status, metadata, created_at, ph_payment_deadline_at
           FROM ph_requests WHERE id=$1::varchar(80) AND payment_sent_at IS NULL FOR UPDATE SKIP LOCKED`,
          [row.id]
        );
        if (locked.rowCount) {
          const done = await finalizeReconciledPh(client, {
            ph: locked.rows[0],
            txHash: verified.transactionHash,
            verifiedRecipients: [recipientA, recipientB],
            blockNumber: verified.blockNumber,
            blockTimestamp: verified.blockTimestamp,
            actor
          });
          if (done) summary.completed++;
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {});
        summary.errors.push({ phId: row.id, error: err.message });
      } finally {
        client.release();
      }
    } catch (err) {
      summary.errors.push({ phId: row.id, error: err.message });
    }
  }

  if (summary.completed > 0) {
    try {
      await require("./telegram/notificationService").flushQueueSafely({ limit: Math.min(40, summary.completed * 4 + 10), timeoutMs: 3500 });
    } catch (_) {}
  }

  return summary;
}

module.exports = { reconcilePendingPhTransactions };
