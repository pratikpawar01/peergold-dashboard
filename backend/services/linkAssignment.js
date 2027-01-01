const { pool } = require("../db");
const blockchain = require("./peergoldBlockchain");
const { assertStreakMaintenanceOpen, getPhPaymentDeadline } = require("./phStreakDeadlines");

const PH_AMOUNT = 20;
const GH_SLICE = 10;

async function getAutomationSettings(db = pool) {
  const result = await db.query("SELECT value FROM app_settings WHERE key='link_assignment_automation'");
  const value = result.rows[0]?.value || {};
  return {
    enabled: value.enabled === true,
    changedBy: value.changedBy || null,
    changedAt: value.changedAt || null,
    reason: value.reason || "",
  };
}

async function setAutomationSettings({ enabled, actor, reason }) {
  if (typeof enabled !== "boolean") {
    throw Object.assign(new Error("Automation enabled must be true or false."), { status: 400 });
  }
  const cleanReason = String(reason || "").trim().slice(0, 500);
  if (!cleanReason) throw Object.assign(new Error("Enter a reason for changing automation state."), { status: 400 });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await client.query(
      `INSERT INTO app_settings(key,value)
       VALUES('link_assignment_automation',jsonb_build_object(
         'enabled',$1::boolean,'changedBy',$2::text,'changedAt',NOW(),'reason',$3::text
       ))
       ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value
       RETURNING value`,
      [enabled, String(actor || "unknown"), cleanReason]
    );
    await client.query(
      `INSERT INTO link_swap_logs(actor_email,action,details)
       VALUES($1,$2,$3::jsonb)`,
      [String(actor || "unknown"), enabled ? "AUTOMATION_ENABLED" : "AUTOMATION_PAUSED",
        JSON.stringify({ enabled, reason: cleanReason })]
    );
    await client.query("COMMIT");
    return result.rows[0].value;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally { client.release(); }
}

async function recordWalletSnapshot(memberId, wallet, result, errorMessage = "") {
  await pool.query(
    `INSERT INTO link_assignment_wallet_snapshots
      (member_id,wallet_address,chain_id,token_address,token_balance,native_balance,block_number,result,details)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
    [memberId, wallet.walletAddress || wallet, wallet.chainId || Number(process.env.PEERGOLD_CHAIN_ID || 97), wallet.tokenAddress || "",
      wallet.tokenBalance ?? null, wallet.nativeBnbBalance ?? null, wallet.blockNumber ?? null,
      result, JSON.stringify(errorMessage ? { error: errorMessage } : { observedAt: wallet.observedAt })]
  );
}

async function processAutomaticAssignments({ limit = 40, actor = "automation" } = {}) {
  const settings = await getAutomationSettings();
  if (!settings.enabled) return { enabled: false, assignedLinks: 0, reason: "Automation is paused." };

  const safeLimit = Math.min(Math.max(Number(limit) || 40, 1), 100);
  const ghResult = await pool.query(
    `SELECT g.id,g.member_id,g.unmatched_balance,GREATEST(g.priority,CASE WHEN g.created_at<=NOW()-INTERVAL '24 hours' THEN 20000 ELSE 0 END) AS priority,g.created_at,g.wallet_address,
            COALESCE(NULLIF(m.verified_wallet_address,''),sw.wallet_address,'') AS receiver_wallet
     FROM gh_requests g
     LEFT JOIN members m ON m.id=g.member_id
     LEFT JOIN system_wallet_profiles sw ON sw.id=g.system_wallet_profile_id
     WHERE g.status='OPEN' AND g.eligible_at<=NOW() AND g.unmatched_balance >= $1::numeric
       AND (g.member_id IS NULL OR (m.status='active' AND NULLIF(m.verified_wallet_address,'') IS NOT NULL))
     ORDER BY GREATEST(g.priority,CASE WHEN g.created_at<=NOW()-INTERVAL '24 hours' THEN 20000 ELSE 0 END) DESC,g.created_at ASC,g.id ASC
     LIMIT $2`,
    [GH_SLICE, safeLimit]
  );
  if (ghResult.rowCount < 2) return { enabled: true, assignedLinks: 0, reason: "Fewer than two eligible GH requests are available." };

  const phResult = await pool.query(
    `SELECT p.id,p.member_id,p.amount,p.unmatched_balance,p.created_at,p.metadata,p.ph_payment_deadline_at,
            m.verified_wallet_address,m.status AS member_status
     FROM ph_requests p
     JOIN members m ON m.id=p.member_id
     WHERE p.status IN ('Approved','Confirmed','PARTIALLY_MATCHED')
       AND p.unmatched_balance >= $1::numeric
       AND p.payment_sent_at IS NULL AND p.expired_at IS NULL
       AND (p.ph_payment_deadline_at IS NULL OR p.ph_payment_deadline_at>NOW())
       AND (p.metadata->>'streakCycleStart' IS NULL OR
            (p.metadata->>'streakCycleStart')::timestamptz +
              CASE WHEN p.metadata->>'zeroStreakNoGrace' = 'true' THEN INTERVAL '24 hours' ELSE INTERVAL '48 hours' END > NOW())
       AND m.status='active'
       AND NULLIF(m.verified_wallet_address,'') IS NOT NULL
     ORDER BY
       COALESCE(
         p.ph_payment_deadline_at,
         CASE WHEN p.metadata->>'streakCycleStart' IS NOT NULL
           THEN (p.metadata->>'streakCycleStart')::timestamptz +
             CASE WHEN p.metadata->>'zeroStreakNoGrace' = 'true' THEN INTERVAL '24 hours' ELSE INTERVAL '48 hours' END
           ELSE p.created_at + INTERVAL '48 hours' END
       ) ASC,
       p.created_at ASC
     LIMIT $2`,
    [PH_AMOUNT, safeLimit]
  );

  let assignedLinks = 0;
  let checkedWallets = 0;
  const walletCache = new Map();

  for (const phCandidate of phResult.rows) {
    if (assignedLinks >= safeLimit) break;
    const phWallet = String(phCandidate.verified_wallet_address || "").toLowerCase();
    if (!/^0x[a-f0-9]{40}$/.test(phWallet)) continue;

    let intelligence = walletCache.get(phWallet);
    if (!intelligence) {
      try {
        intelligence = await blockchain.getWalletIntelligence(phWallet);
        walletCache.set(phWallet, intelligence);
        checkedWallets++;
        await recordWalletSnapshot(phCandidate.member_id, intelligence,
          intelligence.tokenBalance >= PH_AMOUNT && intelligence.nativeBnbBalance > 0 ? "SUFFICIENT" : "INSUFFICIENT");
      } catch (error) {
        await recordWalletSnapshot(phCandidate.member_id, { walletAddress: phWallet }, "UNKNOWN", error.message);
        continue;
      }
    }
    if (intelligence.tokenBalance < PH_AMOUNT || intelligence.nativeBnbBalance <= 0) continue;

    const chosen = [];
    for (const gh of ghResult.rows) {
      if (chosen.length === 2) break;
      if (Number(gh.unmatched_balance) < GH_SLICE) continue;
      if (gh.member_id && String(gh.member_id) === String(phCandidate.member_id)) continue;
      const ghWallet = String(gh.receiver_wallet || "").toLowerCase();
      if (ghWallet && ghWallet === phWallet) continue;
      chosen.push(gh);
    }
    if (chosen.length !== 2) continue;

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const currentSettings = await client.query("SELECT value FROM app_settings WHERE key='link_assignment_automation' FOR UPDATE");
      if (currentSettings.rows[0]?.value?.enabled !== true) {
        await client.query("ROLLBACK");
        return { enabled: false, assignedLinks, checkedWallets, reason: "Automation was paused during this run." };
      }
      const phLock = await client.query(
        `SELECT p.*,m.verified_wallet_address,m.status AS member_status
         FROM ph_requests p JOIN members m ON m.id=p.member_id
         WHERE p.id=$1 FOR UPDATE OF p,m`, [phCandidate.id]
      );
      const ph = phLock.rows[0];
      if (!ph || ph.member_status !== "active" || ph.payment_sent_at || ph.expired_at ||
          !["Approved","Confirmed","PARTIALLY_MATCHED"].includes(ph.status) ||
          Number(ph.unmatched_balance) < PH_AMOUNT ||
          String(ph.verified_wallet_address || "").toLowerCase() !== phWallet) {
        await client.query("ROLLBACK");
        continue;
      }
      let paymentDeadline;
      try {
        assertStreakMaintenanceOpen(ph);
        paymentDeadline = ph.ph_payment_deadline_at ? new Date(ph.ph_payment_deadline_at) : getPhPaymentDeadline(ph);
      } catch {
        await client.query("ROLLBACK");
        continue;
      }

      const cycleKey = String(ph.metadata?.streakCycleStart || ph.created_at);
      const selectedIds = chosen.map(row => row.id).sort();
      const lockedGh = await client.query(
        `SELECT g.*,m.status AS member_status,sw.active AS system_active,
                COALESCE(NULLIF(m.verified_wallet_address,''),sw.wallet_address,'') AS receiver_wallet
         FROM gh_requests g
         LEFT JOIN members m ON m.id=g.member_id
         LEFT JOIN system_wallet_profiles sw ON sw.id=g.system_wallet_profile_id
         WHERE g.id=ANY($1::varchar[]) ORDER BY g.id FOR UPDATE OF g`,
        [selectedIds]
      );
      if (lockedGh.rowCount !== 2) { await client.query("ROLLBACK"); continue; }

      let valid = true;
      for (const gh of lockedGh.rows) {
        if (gh.status !== "OPEN" || new Date(gh.eligible_at).getTime() > Date.now() ||
            Number(gh.unmatched_balance) < GH_SLICE ||
            (gh.member_id && gh.member_status !== "active") ||
            (!gh.member_id && gh.system_wallet_profile_id && gh.system_active !== true) ||
            (gh.member_id && String(gh.member_id) === String(ph.member_id)) ||
            !/^0x[a-fA-F0-9]{40}$/.test(String(gh.receiver_wallet || "")) ||
            String(gh.receiver_wallet).toLowerCase() === phWallet) {
          valid = false; break;
        }
        const exclusion = await client.query(
          `SELECT 1 FROM gh_assignment_exclusions
           WHERE gh_id=$1 AND ph_member_id=$2 AND ph_cycle_key=$3 LIMIT 1`,
          [gh.id, ph.member_id, cycleKey]
        );
        if (exclusion.rowCount) { valid = false; break; }
        if (!gh.member_id) {
          const sw = await client.query("SELECT id,wallet_address FROM system_wallet_profiles WHERE id=$1 AND active=TRUE FOR UPDATE", [gh.system_wallet_profile_id]);
          if (!sw.rowCount || !/^0x[a-fA-F0-9]{40}$/.test(String(sw.rows[0]?.wallet_address || ""))) { valid = false; break; }
        }
      }
      if (!valid) { await client.query("ROLLBACK"); continue; }

      // Use the fresh wallet intelligence snapshot fetched just above before
      // acquiring row locks so live RPC calls never stall DB connections.
      if (intelligence.tokenBalance < PH_AMOUNT || intelligence.nativeBnbBalance <= 0) {
        await client.query("ROLLBACK");
        continue;
      }
      await client.query(
        `INSERT INTO link_assignment_wallet_snapshots
          (member_id,wallet_address,chain_id,token_address,token_balance,native_balance,block_number,result,details)
         VALUES($1,$2,$3,$4,$5,$6,$7,'SUFFICIENT',$8::jsonb)`,
        [ph.member_id,intelligence.walletAddress,intelligence.chainId,intelligence.tokenAddress,
         intelligence.tokenBalance,intelligence.nativeBnbBalance,intelligence.blockNumber,
         JSON.stringify({observedAt:intelligence.observedAt,recheckedBeforeReservation:false})]
      );

      for (const gh of lockedGh.rows) {
        await client.query(
          `UPDATE gh_requests SET unmatched_balance=unmatched_balance-$1::numeric,
             status=CASE WHEN unmatched_balance-$1::numeric<=0 THEN 'MATCHED' ELSE 'OPEN' END
           WHERE id=$2`,
          [GH_SLICE, gh.id]
        );
        const link = await client.query(
          `INSERT INTO help_links(ph_id,gh_id,sender_id,receiver_id,system_wallet_profile_id,amount,status,expires_at)
           VALUES($1,$2,$3,$4,$5,$6::numeric,'PENDING',NOW()+INTERVAL '24 hours') RETURNING id`,
          [ph.id, gh.id, ph.member_id, gh.member_id, gh.system_wallet_profile_id || null, GH_SLICE]
        );
        await client.query(
          `INSERT INTO link_swap_logs(actor_email,action,link_id,details)
           VALUES($1,'AUTO_LINK_ASSIGNED',$2,$3::jsonb)`,
          [actor, link.rows[0].id, JSON.stringify({ phId: ph.id, ghId: gh.id, amount: GH_SLICE, walletBalance: intelligence.tokenBalance, blockNumber: intelligence.blockNumber })]
        );
        assignedLinks++;
      }
      await client.query(
        `UPDATE ph_requests SET unmatched_balance=unmatched_balance-$1::numeric,
          recipient_details_visible_at=COALESCE(recipient_details_visible_at,NOW()),
          ph_payment_deadline_at=COALESCE(ph_payment_deadline_at,$3::timestamptz),
          status='Awaiting PH Payment'
         WHERE id=$2`,
        [PH_AMOUNT, ph.id, paymentDeadline]
      );
      await client.query("COMMIT");
      // Keep the in-memory GH balances synced so subsequent PH rows in this same
      // batch don't collide on an already-consumed 10 USDT GH slice and roll back.
      for (const usedGh of chosen) {
        usedGh.unmatched_balance = Math.max(0, Number(usedGh.unmatched_balance || 0) - GH_SLICE);
      }
      // One PH is fully assigned by this two-link split; do not reuse it in this cycle.
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  if (assignedLinks > 0) {
    await require("./telegram/notificationService").flushQueueSafely({ limit: Math.min(25, assignedLinks * 2 + 4) });
  }
  return { enabled: true, assignedLinks, checkedWallets };
}

module.exports = { getAutomationSettings, setAutomationSettings, processAutomaticAssignments };
