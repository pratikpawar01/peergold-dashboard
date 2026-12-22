const { pool } = require('../db');

/**
 * Revert only post-completion commitment upgrades that were never submitted as
 * PH requests before the next IST midnight. The member lock serializes this
 * worker with /ph-streak/commit and /ph-requests/request-batch.
 */
async function expireUnrequestedPostCompletionUpgrades({ memberId = null, limit = 500 } = {}) {
  const safeLimit = Math.max(1, Math.min(1000, Number(limit) || 500));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const candidateSql = `SELECT DISTINCT i.member_id
      FROM ph_streak_upgrade_intents i
      WHERE i.status='PENDING' AND i.expires_at<=NOW()
        AND ($1::uuid IS NULL OR i.member_id=$1::uuid)
      ORDER BY i.member_id LIMIT $2`;
    const candidates = await client.query(candidateSql, [memberId, safeLimit]);
    let reverted = 0;

    for (const candidate of candidates.rows) {
      await client.query('SELECT id FROM members WHERE id=$1::uuid FOR UPDATE', [candidate.member_id]);
      const expired = await client.query(`SELECT i.*
        FROM ph_streak_upgrade_intents i
        WHERE i.member_id=$1::uuid AND i.status='PENDING' AND i.expires_at<=NOW()
          AND NOT EXISTS (
            SELECT 1 FROM ph_streak_cycle_group_requests cgr
            WHERE cgr.cycle_id=i.cycle_id AND cgr.group_id=i.group_id
          )
        ORDER BY i.created_at
        FOR UPDATE`, [candidate.member_id]);

      for (const intent of expired.rows) {
        const archived = await client.query(`UPDATE ph_streak_commitment_groups
          SET status='ARCHIVED'
          WHERE id=$1::uuid AND member_id=$2::uuid AND status='ACTIVE'
          RETURNING id`, [intent.group_id, intent.member_id]);
        const updated = await client.query(`UPDATE ph_streak_upgrade_intents
          SET status='REVERTED',reverted_at=NOW()
          WHERE id=$1::uuid AND status='PENDING' RETURNING id`, [intent.id]);
        if (!updated.rowCount) continue;
        await client.query(`INSERT INTO ph_streak_event_history(
            member_id,cycle_id,group_id,event_key,event_type,ph_quantity,status,details
          ) VALUES($1::uuid,$2::uuid,$3::uuid,$4,'PH_UPGRADE_REVERTED',$5,'REVERTED',$6::jsonb)
          ON CONFLICT(event_key) DO NOTHING`, [
          intent.member_id, intent.cycle_id, intent.group_id,
          `ph-upgrade-reverted:${intent.id}`, Number(intent.upgraded_commitment - intent.previous_commitment),
          JSON.stringify({
            previousCommitment: Number(intent.previous_commitment),
            upgradedCommitment: Number(intent.upgraded_commitment),
            reason: 'NO_ADDITIONAL_PH_REQUEST_BEFORE_IST_MIDNIGHT',
            revertedAt: new Date().toISOString(),
            groupArchived: Boolean(archived.rowCount),
            originalCompletedStreakPreserved: true,
          }),
        ]);
        if (archived.rowCount) reverted++;
        // Keep the completed cycle's displayed commitment aligned with the
        // qualification groups that remain active after this individual revert.
        await client.query(`UPDATE ph_streak_daily_cycles c
          SET commitment_total=COALESCE((
            SELECT SUM(g.ph_quantity)::int
            FROM ph_streak_cycle_groups cg
            JOIN ph_streak_commitment_groups g ON g.id=cg.group_id
            WHERE cg.cycle_id=c.id AND g.status='ACTIVE'
          ),c.commitment_total),
          requested_quantity=(SELECT COUNT(*)::int FROM ph_streak_cycle_requests cr WHERE cr.cycle_id=c.id)
          WHERE c.id=$1::uuid AND c.status='COMPLETED'`, [intent.cycle_id]);
      }
    }

    // A post-completion upgrade that was actually requested suspends the
    // previously-counted streak until every additional PH is paid. Its grace
    // deadline is the fixed IST midnight cutoff + 24 hours (cycle start + 48h).
    const requestedCandidates = await client.query(`SELECT DISTINCT member_id
      FROM ph_streak_daily_cycles
      WHERE post_completion_upgrade_pending=TRUE
        AND post_completion_upgrade_grace_deadline_at<=NOW()
        AND status='COMPLETED'
        AND ($1::uuid IS NULL OR member_id=$1::uuid)
      ORDER BY member_id LIMIT $2`, [memberId, safeLimit]);
    for (const candidate of requestedCandidates.rows) {
      await client.query('SELECT id FROM members WHERE id=$1::uuid FOR UPDATE', [candidate.member_id]);
      const expiredCycles = await client.query(`SELECT c.*
        FROM ph_streak_daily_cycles c
        WHERE c.member_id=$1::uuid AND c.post_completion_upgrade_pending=TRUE
          AND c.post_completion_upgrade_grace_deadline_at<=NOW()
          AND c.status='COMPLETED'
        ORDER BY c.cycle_date FOR UPDATE`, [candidate.member_id]);
      for (const cycle of expiredCycles.rows) {
        if (cycle.status !== 'RESTORATION') {
          await client.query(`UPDATE ph_streak_daily_cycles
            SET status='RESTORATION',
                restoration_deadline_at=COALESCE(restoration_deadline_at,post_completion_upgrade_grace_deadline_at),
                restore_available_at=COALESCE(restore_available_at,post_completion_upgrade_grace_deadline_at),
                restore_expires_at=COALESCE(restore_expires_at,post_completion_upgrade_grace_deadline_at+INTERVAL '24 hours'),
                break_stage=COALESCE(NULLIF(break_stage,0),post_completion_upgrade_streak_before,successful_cycle_number,0),
                break_total_ph=CASE WHEN break_total_ph=0 THEN COALESCE((SELECT COUNT(*)::int FROM ph_requests WHERE member_id=$2::uuid AND payment_sent_at IS NOT NULL),0) ELSE break_total_ph END,
                break_total_ph_value=CASE WHEN break_total_ph_value=0 THEN COALESCE((SELECT SUM(amount) FROM ph_requests WHERE member_id=$2::uuid AND payment_sent_at IS NOT NULL),0) ELSE break_total_ph_value END
            WHERE id=$1::uuid AND post_completion_upgrade_pending=TRUE`, [cycle.id, candidate.member_id]);
          await client.query(`INSERT INTO ph_streak_event_history(member_id,cycle_id,event_key,event_type,streak_number,ph_quantity,status,details)
            VALUES($1::uuid,$2::uuid,$3,'STREAK_BREAK_EXTRA_PH',$4,
              GREATEST(0,$5::int),'RESTORATION',$6::jsonb) ON CONFLICT(event_key) DO NOTHING`, [
            candidate.member_id, cycle.id, `streak-upgrade-break:${cycle.id}`,
            Number(cycle.post_completion_upgrade_streak_before || cycle.successful_cycle_number || 0),
            Number(cycle.commitment_total || 0), JSON.stringify({
              reason: 'REQUESTED_EXTRA_PH_NOT_PAID_WITHIN_FIXED_CYCLE_AND_GRACE',
              graceDeadlineAt: cycle.post_completion_upgrade_grace_deadline_at,
              restorationStartsAt: cycle.post_completion_upgrade_grace_deadline_at,
              originalStreakStage: Number(cycle.post_completion_upgrade_streak_before || cycle.successful_cycle_number || 0),
              paymentRecordsPreserved: true,
            })
          ]);
        }
      }
    }

    await client.query('COMMIT');
    return { processedMembers: candidates.rowCount, reverted, requestedUpgradeCyclesMovedToRestoration: requestedCandidates.rowCount };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { expireUnrequestedPostCompletionUpgrades };
