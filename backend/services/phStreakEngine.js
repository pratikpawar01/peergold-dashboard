const { generateId } = require('../idGenerator');
const { isZeroStreakPh, getStreakCycleStartMs, getPhGraceDeadlineMs } = require('./phStreakDeadlines');

const DEFAULT_MAX_GROUP_STREAK_DAYS = 45;

async function getMaxGroupStreakDays(client) {
  try {
    const r = await client.query("SELECT value FROM app_settings WHERE key='platform_settings'");
    const raw = Number(r.rows[0]?.value?.maxGroupStreakDays);
    if (Number.isInteger(raw) && raw >= 7 && raw <= 365) return raw;
  } catch {
    // Fallback safely to 45 if app_settings is unavailable.
  }
  return DEFAULT_MAX_GROUP_STREAK_DAYS;
}

async function completeGroupIfLimitReached(client, { memberId, cycleId, group, next, defaultMaxDays }) {
  const maxDays = Number(group.max_streak_days || defaultMaxDays || DEFAULT_MAX_GROUP_STREAK_DAYS);
  if (next < maxDays) return { completed: false, maxDays };

  const activeBeforeRes = await client.query(
    `SELECT COALESCE(SUM(ph_quantity),0)::int AS total FROM ph_streak_commitment_groups WHERE member_id=$1::uuid AND status='ACTIVE'`,
    [memberId]
  );
  const previousActivePh = Number(activeBeforeRes.rows[0]?.total || 0);

  const closed = await client.query(
    `UPDATE ph_streak_commitment_groups
     SET status='COMPLETED', completed_at=COALESCE(completed_at, NOW())
     WHERE id=$1::uuid AND status='ACTIVE'
     RETURNING id`,
    [group.id]
  );
  if (!closed.rowCount) return { completed: false, maxDays };

  const activeAfterRes = await client.query(
    `SELECT COALESCE(SUM(ph_quantity),0)::int AS total FROM ph_streak_commitment_groups WHERE member_id=$1::uuid AND status='ACTIVE'`,
    [memberId]
  );
  const newActivePh = Number(activeAfterRes.rows[0]?.total || 0);
  const ghReleasesCompleted = Math.max(0, next - 6);

  await client.query(
    `INSERT INTO ph_streak_event_history(member_id,cycle_id,group_id,event_key,event_type,streak_number,ph_quantity,status,details)
     VALUES($1::uuid,$2::uuid,$3::uuid,$4,'GROUP_COMPLETED',$5,$6,'COMPLETED',$7::jsonb)
     ON CONFLICT(event_key) DO NOTHING`,
    [
      memberId,
      cycleId,
      group.id,
      `streak-group-completed:${group.id}`,
      next,
      Number(group.ph_quantity),
      JSON.stringify({
        groupNumber: Number(group.group_number),
        phQuantity: Number(group.ph_quantity),
        maxStreakDays: maxDays,
        ghReleasesCompleted,
        previousActivePh,
        newActivePh
      })
    ]
  );

  // Best-effort Telegram notification (never fail verified PH if table is absent).
  try {
    await client.query(
      `INSERT INTO telegram_notification_queue(event_key,member_id,event_type,payload)
       VALUES($1,$2::uuid,'GROUP_STREAK_COMPLETED',$3::jsonb)
       ON CONFLICT(event_key) DO NOTHING`,
      [
        `group-completed:${group.id}`,
        memberId,
        JSON.stringify({
          groupNumber: Number(group.group_number),
          phQuantity: Number(group.ph_quantity),
          streakCount: next,
          maxStreakDays: maxDays,
          ghReleasesCompleted,
          previousActivePh,
          newActivePh
        })
      ]
    );
  } catch {
    // Non-blocking notification failure.
  }

  return { completed: true, maxDays, previousActivePh, newActivePh };
}

// PostgreSQL DATE columns come back from node-pg as JS Date objects in local time.
// String(date).slice(0, 10) produces "Thu Dec 24" (Invalid Date!) instead of "2026-12-24".
function toIsoDateKey(value) {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value.trim())) {
    return value.trim().slice(0, 10);
  }
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

async function releaseQualifiedGroupGH(client, { memberId, group, cycleId, successNumber }) {
  if (successNumber < 7) return;
  const source = await client.query(
    `SELECT c.id FROM ph_streak_cycle_groups scg
     JOIN ph_streak_daily_cycles c ON c.id=scg.cycle_id
     WHERE scg.group_id=$1::uuid AND scg.success_number=$2
       AND (c.status='COMPLETED' OR (c.status='RESTORATION' AND (c.post_completion_upgrade_pending=TRUE OR c.restored_at IS NOT NULL)))`,
    [group.id, successNumber - 6]
  );
  if (!source.rowCount) return;
  const sourceCycleId = source.rows[0].id;
  const sourcePH = await client.query(
    `SELECT ph_id FROM ph_streak_cycle_group_requests WHERE cycle_id=$1::uuid AND group_id=$2::uuid ORDER BY ph_id`,
    [sourceCycleId, group.id]
  );
  for (const row of sourcePH.rows) {
    const existingMaster = await client.query(
      `SELECT metadata->>'masterGhId' AS master_gh_id FROM gh_requests
       WHERE source_ph_id=$1 AND COALESCE(metadata->>'masterGhId','') <> '' LIMIT 1`,
      [row.ph_id]
    );
    const masterGhId = existingMaster.rows[0]?.master_gh_id || generateId('GH');
    for (let installment = 1; installment <= 3; installment++) {
      let inserted = { rowCount: 0, rows: [] };
      for (let attempt = 0; attempt < 10; attempt++) {
        const ghId = generateId('GHO');
        try {
          inserted = await client.query(
            `INSERT INTO gh_requests(id,member_id,member_name,requested_amount,unmatched_balance,status,metadata,gh_type,eligible_at,source_ph_id,source_installment)
             SELECT $1,p.member_id,p.member_name,10,10,'OPEN',$2::jsonb,'PH_USER',NOW(),p.id,$3
             FROM ph_requests p WHERE p.id=$4
             ON CONFLICT(source_ph_id,source_installment) WHERE source_ph_id IS NOT NULL DO NOTHING RETURNING id`,
            [ghId, JSON.stringify({ source:'PH_STREAK',groupId:group.id,groupNumber:Number(group.group_number||0),sourceCycleId,sourceSuccessNumber:successNumber-6,releasedAtSuccess:successNumber,installment,installments:3,receivingWindowHours:24,masterGhId }), installment, row.ph_id]
          );
          break;
        } catch (err) {
          if (err.code !== '23505' || attempt === 9) throw err;
        }
      }
      if (inserted.rowCount) {
        await client.query(
          `INSERT INTO ph_streak_gh_releases(group_id,source_cycle_id,source_ph_id,installment,gh_id)
           VALUES($1::uuid,$2::uuid,$3,$4,$5) ON CONFLICT(group_id,source_ph_id,installment) DO NOTHING`,
          [group.id,sourceCycleId,row.ph_id,installment,inserted.rows[0].id]
        );
        await client.query(
          `INSERT INTO ph_streak_event_history(member_id,cycle_id,group_id,event_key,event_type,streak_number,ph_quantity,ph_value,status,details)
           VALUES($1::uuid,$2::uuid,$3::uuid,$4,'GH_ELIGIBLE',$5,1,10,'ELIGIBLE',$6::jsonb) ON CONFLICT(event_key) DO NOTHING`,
          [memberId,sourceCycleId,group.id,`gh-release:${inserted.rows[0].id}`,successNumber,JSON.stringify({ghRequestId:inserted.rows[0].id,masterGhId,sourcePhId:row.ph_id,installment,installments:3})]
        );
      }
    }
  }
}

async function recordVerifiedPH(client, { ph, memberId, transactionHash, verifiedAt }) {
  const cycleId = String(ph.metadata?.streakCycleId || '');
  if (!cycleId) return { tracked: false };
  const cycleResult = await client.query(
    `SELECT * FROM ph_streak_daily_cycles WHERE id=$1::uuid AND member_id=$2::uuid FOR UPDATE`,
    [cycleId, memberId]
  );
  if (!cycleResult.rowCount) return { tracked: false };
  const cycle = cycleResult.rows[0];
  const minedAtMs = Number.isFinite(Number(verifiedAt))
    ? Number(verifiedAt) * (Number(verifiedAt) < 10_000_000_000 ? 1000 : 1)
    : (verifiedAt ? new Date(verifiedAt).getTime() : Date.now());
  if (!Number.isFinite(minedAtMs)) throw Object.assign(new Error('The verified PH transaction is missing a valid blockchain timestamp.'), { status: 503 });
  const cycleStartMs = getStreakCycleStartMs(ph);
  const graceDeadlineMs = getPhGraceDeadlineMs(ph);
  const regularDeadlineMs = cycleStartMs === null ? null : cycleStartMs + 24 * 60 * 60 * 1000;
  const streakStatus = await client.query(`SELECT streak_active FROM ph_streak_member_state WHERE member_id=$1::uuid FOR UPDATE`,[memberId]);
  const cycleGroup = await client.query(`SELECT COUNT(*)::int AS group_count,BOOL_OR(g.status='ACTIVE') AS has_active_group,
      BOOL_OR(cg.is_incremental=TRUE) AS has_incremental_groups
    FROM ph_streak_cycle_groups cg JOIN ph_streak_commitment_groups g ON g.id=cg.group_id
    WHERE cg.cycle_id=$1::uuid`,[cycleId]);
  if (!cycleGroup.rowCount || Number(cycleGroup.rows[0].group_count||0)===0) return { tracked:true, lapsed:true };
  // A delayed backend confirmation may arrive after the current streak generation
  // was archived. Keep the on-chain completion in its original cycle history, but
  // never add it to a newer/current streak generation.
  const canAdvanceCurrentStreak = Boolean(streakStatus.rowCount && streakStatus.rows[0].streak_active !== false && cycleGroup.rows[0].has_active_group);

  // The PH grace deadline is the fixed daily cutoff plus 24 additional hours.
  // Use the mined block timestamp (not backend confirmation time) so delayed
  // reconciliation cannot invalidate an on-time blockchain payment.
  if (graceDeadlineMs !== null && minedAtMs > graceDeadlineMs) {
    const deadline = new Date(graceDeadlineMs).toISOString();
    if (!isZeroStreakPh(ph)) {
      await client.query(`UPDATE ph_streak_daily_cycles
        SET status=CASE WHEN status IN ('PENDING','RESTORATION') OR post_completion_upgrade_pending=TRUE THEN 'RESTORATION' ELSE status END,
            restoration_deadline_at=COALESCE(restoration_deadline_at,$2::timestamptz),
            restore_available_at=COALESCE(restore_available_at,$2::timestamptz),
            restore_expires_at=COALESCE(restore_expires_at,$2::timestamptz+INTERVAL '24 hours'),
            break_stage=CASE WHEN post_completion_upgrade_pending=TRUE THEN COALESCE(post_completion_upgrade_streak_before,successful_cycle_number,break_stage) ELSE break_stage END
        WHERE id=$1::uuid`,[cycleId,deadline]);
    }
    await client.query(`INSERT INTO ph_streak_event_history(member_id,cycle_id,event_key,event_type,ph_quantity,ph_value,status,transaction_hash,details)
      VALUES($1::uuid,$2::uuid,$3,'PH_COMPLETED_LATE',1,$4,'LATE_NOT_COUNTED',$5,$6::jsonb)
      ON CONFLICT(event_key) DO NOTHING`,
      [memberId,cycleId,`ph-completed:${ph.id}`,Number(ph.amount||20),transactionHash||null,
        JSON.stringify({phRequestId:ph.id,verifiedAt:new Date(minedAtMs).toISOString(),graceDeadline:new Date(graceDeadlineMs).toISOString()})]);
    return { tracked:true, late:true, counted:false, graceDeadline:new Date(graceDeadlineMs).toISOString() };
  }

  const completionStatus = regularDeadlineMs !== null && minedAtMs >= regularDeadlineMs ? 'BUFFER_COMPLETED' : 'COMPLETED';
  await client.query(`INSERT INTO ph_streak_event_history(member_id,cycle_id,event_key,event_type,ph_quantity,ph_value,status,transaction_hash,details)
    VALUES($1::uuid,$2::uuid,$3,'PH_COMPLETED',1,$4,$7,$5,$6::jsonb) ON CONFLICT(event_key) DO NOTHING`,
    [memberId,cycleId,`ph-completed:${ph.id}`,Number(ph.amount||20),transactionHash||null,
      JSON.stringify({phRequestId:ph.id,verifiedAt:new Date(minedAtMs).toISOString(),completionWindow:completionStatus}),completionStatus]);
  const marked = await client.query(
    `UPDATE ph_streak_cycle_requests SET completed_at=COALESCE(completed_at,$3::timestamptz)
     WHERE cycle_id=$1::uuid AND ph_id=$2 AND completed_at IS NULL RETURNING ph_id`,
    [cycleId, ph.id, new Date(minedAtMs)]
  );
  if (!marked.rowCount) return { tracked: true, alreadyCounted: true };

  // A member may increase commitment after completing today's original cycle.
  // Such PH requests are attached to the same completed date but marked as an
  // incremental group. Complete that group's own qualification only; never
  // reopen/re-award the already-counted daily streak.
  if (cycle.status === 'COMPLETED' || cycle.post_completion_upgrade_pending === true || cycleGroup.rows[0]?.has_incremental_groups === true) {
    const incrementalGroups = await client.query(
      `SELECT g.id,g.group_number,g.ph_quantity,g.successful_streak_count,g.max_streak_days
       FROM ph_streak_cycle_group_requests cgr
       JOIN ph_streak_cycle_groups cg ON cg.cycle_id=cgr.cycle_id AND cg.group_id=cgr.group_id
       JOIN ph_streak_commitment_groups g ON g.id=cgr.group_id
       WHERE cgr.cycle_id=$1::uuid AND cgr.ph_id=$2 AND cg.is_incremental=TRUE AND g.status='ACTIVE'
       FOR UPDATE OF g`, [cycleId, ph.id]
    );
    const cycleCount = await client.query(
      `SELECT COUNT(*)::int AS completed FROM ph_streak_cycle_requests
       WHERE cycle_id=$1::uuid AND completed_at IS NOT NULL`, [cycleId]
    );
    const completed = Number(cycleCount.rows[0].completed || 0);
    await client.query(`UPDATE ph_streak_daily_cycles SET completed_quantity=$2 WHERE id=$1::uuid`, [cycleId, completed]);
    await client.query(`UPDATE ph_streak_event_history SET streak_number=$2
      WHERE cycle_id=$1::uuid AND event_type IN ('PH_REQUESTED','PH_COMPLETED')`,
      [cycleId,Number(cycle.successful_cycle_number||0)]);
    if (!canAdvanceCurrentStreak) {
      return { tracked:true, completed, required:Number(cycle.commitment_total), incremental:true, dailyStreakCredited:false, groupAdvanced:false };
    }
    const defaultMaxDays = await getMaxGroupStreakDays(client);
    for (const group of incrementalGroups.rows) {
      const progress = await client.query(
        `SELECT COUNT(*)::int AS required,COUNT(*) FILTER (WHERE cr.completed_at IS NOT NULL)::int AS completed
         FROM ph_streak_cycle_group_requests cgr
         LEFT JOIN ph_streak_cycle_requests cr ON cr.cycle_id=cgr.cycle_id AND cr.ph_id=cgr.ph_id
         WHERE cgr.cycle_id=$1::uuid AND cgr.group_id=$2::uuid`, [cycleId,group.id]
      );
      const groupRequired = Number(progress.rows[0]?.required || 0);
      const groupCompleted = Number(progress.rows[0]?.completed || 0);
      if (groupCompleted < Number(group.ph_quantity) || groupCompleted < groupRequired) continue;
      const next = Number(group.successful_streak_count || 0) + 1;
      const event = await client.query(
        `INSERT INTO ph_streak_event_history(member_id,cycle_id,group_id,event_key,event_type,streak_number,ph_quantity,status,details)
         VALUES($1::uuid,$2::uuid,$3::uuid,$4,'STREAK_COMPLETED',$5,$6,'COMPLETED',$7::jsonb)
         ON CONFLICT(event_key) DO NOTHING RETURNING id`,
        [memberId,cycleId,group.id,`streak-group:${group.id}:${next}`,next,Number(group.ph_quantity),
          JSON.stringify({groupNumber:group.group_number,maxStreakDays:Number(group.max_streak_days||defaultMaxDays||DEFAULT_MAX_GROUP_STREAK_DAYS),qualificationTarget:7,incrementalSameDay:true,dailyStreakCredited:false})]
      );
      if (!event.rowCount) continue;
      await client.query(`UPDATE ph_streak_commitment_groups SET successful_streak_count=$2,
        qualified_at=CASE WHEN $2>=7 THEN COALESCE(qualified_at,NOW()) ELSE qualified_at END WHERE id=$1::uuid`, [group.id,next]);
      await client.query(`UPDATE ph_streak_cycle_groups SET success_number=$3 WHERE cycle_id=$1::uuid AND group_id=$2::uuid`, [cycleId,group.id,next]);
      await releaseQualifiedGroupGH(client,{memberId,group,cycleId,successNumber:next});
      await completeGroupIfLimitReached(client,{memberId,cycleId,group,next,defaultMaxDays});
    }
    if (cycle.post_completion_upgrade_pending === true) {
      // Legacy safety cleanup only: streak-revert system is retired.
      await client.query(`UPDATE ph_streak_daily_cycles SET status='COMPLETED',post_completion_upgrade_pending=FALSE
        WHERE id=$1::uuid AND post_completion_upgrade_pending=TRUE`,[cycleId]);
    }
    return { tracked:true, completed, required:Number(cycle.commitment_total), incremental:true, dailyStreakCredited:false };
  }

  const count = await client.query(
    `SELECT COUNT(*)::int AS completed FROM ph_streak_cycle_requests
     WHERE cycle_id=$1::uuid AND completed_at IS NOT NULL`, [cycleId]
  );
  const completed = Number(count.rows[0].completed || 0);
  await client.query(`UPDATE ph_streak_daily_cycles SET completed_quantity=$2 WHERE id=$1::uuid`, [cycleId, completed]);
  if (completed < Number(cycle.commitment_total)) return { tracked: true, completed, required: Number(cycle.commitment_total) };
  const finish = await client.query(
    `UPDATE ph_streak_daily_cycles SET status='COMPLETED',completed_at=COALESCE(completed_at,$2::timestamptz)
     WHERE id=$1::uuid AND status<>'COMPLETED' RETURNING id`, [cycleId, new Date(minedAtMs)]
  );
  if (!finish.rowCount) return { tracked: true, completed, alreadyCompleted: true };
  if (!canAdvanceCurrentStreak) {
    return { tracked:true, completed, required:Number(cycle.commitment_total), cycleCompleted:true, reconciled:true, streakAdvanced:false, completionStatus };
  }

  await client.query(`INSERT INTO ph_streak_member_state(member_id) VALUES($1::uuid) ON CONFLICT(member_id) DO NOTHING`,[memberId]);
  const memberState=await client.query(`SELECT overall_successful_streak_count,last_successful_cycle_date::text AS last_successful_cycle_date
    FROM ph_streak_member_state WHERE member_id=$1::uuid FOR UPDATE`,[memberId]);
  const lastDateKey=toIsoDateKey(memberState.rows[0]?.last_successful_cycle_date);
  const cycleDate=toIsoDateKey(cycle.cycle_date);
  const completionIstDate=new Date(minedAtMs + 330 * 60 * 1000).toISOString().slice(0, 10);
  // When a missed cycle is finished inside the 24h Grace Period on a later IST day,
  // record last_successful_cycle_date as the actual IST completion date so tomorrow
  // counts as consecutive (+1) instead of resetting the streak to 1.
  const effectiveCycleDate=(completionStatus==='BUFFER_COMPLETED' && completionIstDate && completionIstDate>cycleDate)
    ? completionIstDate
    : cycleDate;
  const targetLastDate=(lastDateKey && lastDateKey>effectiveCycleDate) ? lastDateKey : effectiveCycleDate;
  const sameCycleDate = Boolean(lastDateKey && (lastDateKey === cycleDate || lastDateKey === effectiveCycleDate));
  const cycleDayDiffMs = (lastDateKey && cycleDate)
    ? Date.parse(`${cycleDate}T00:00:00Z`) - Date.parse(`${lastDateKey}T00:00:00Z`)
    : NaN;
  const effectiveDayDiffMs = (lastDateKey && effectiveCycleDate)
    ? Date.parse(`${effectiveCycleDate}T00:00:00Z`) - Date.parse(`${lastDateKey}T00:00:00Z`)
    : NaN;
  const consecutive = cycleDayDiffMs === 86400000 || effectiveDayDiffMs === 86400000;
  const overallCurrent=Number(memberState.rows[0].overall_successful_streak_count||0);
  const olderThanLast = Boolean(lastDateKey && lastDateKey > effectiveCycleDate);
  const overallNext=olderThanLast ? Math.max(overallCurrent, 1) : (sameCycleDate?overallCurrent:(consecutive?overallCurrent+1:1));
  await client.query(`UPDATE ph_streak_member_state SET overall_successful_streak_count=$2,last_successful_cycle_date=$3::date,updated_at=NOW() WHERE member_id=$1::uuid`,[memberId,overallNext,targetLastDate]);
  await client.query(`UPDATE ph_streak_daily_cycles SET successful_cycle_number=$2 WHERE id=$1::uuid`,[cycleId,overallNext]);
  await client.query(`UPDATE ph_streak_event_history SET streak_number=$2
    WHERE cycle_id=$1::uuid AND event_type IN ('PH_REQUESTED','PH_COMPLETED')`,[cycleId,overallNext]);
  // Enqueue the 1st Telegram notification (Platform Streak WITH HD banner photo)
  // strictly BEFORE the group-wise STREAK_UPDATED alerts (2nd notification, text only).
  await client.query(
    `INSERT INTO telegram_notification_queue(event_key,member_id,event_type,payload)
     SELECT $1,m.id,'PLATFORM_STREAK_COMPLETED',$3::jsonb
     FROM members m
     WHERE m.id=$2::uuid AND m.status='active'
     ON CONFLICT(event_key) DO NOTHING`,
    [
      `platform-streak-completed:${cycleId}`,
      memberId,
      JSON.stringify({
        streakCount: overallNext,
        cycleId,
        cycleDate: targetLastDate,
        completedPhCount: completed
      })
    ]
  );
  const defaultMaxDays = await getMaxGroupStreakDays(client);
  const groups = await client.query(
    `SELECT g.id,g.group_number,g.ph_quantity,g.successful_streak_count,g.max_streak_days
     FROM ph_streak_cycle_groups cg JOIN ph_streak_commitment_groups g ON g.id=cg.group_id
     WHERE cg.cycle_id=$1::uuid AND g.status='ACTIVE' AND cg.is_incremental=FALSE ORDER BY g.group_number FOR UPDATE OF g`, [cycleId]
  );
  for (const group of groups.rows) {
    const next = Number(group.successful_streak_count) + 1;
    await client.query(`UPDATE ph_streak_commitment_groups SET successful_streak_count=$2,
      qualified_at=CASE WHEN $2>=7 THEN COALESCE(qualified_at,NOW()) ELSE qualified_at END WHERE id=$1::uuid`, [group.id, next]);
    await client.query(`UPDATE ph_streak_cycle_groups SET success_number=$2 WHERE cycle_id=$1::uuid AND group_id=$3::uuid`, [cycleId,next,group.id]);
    await client.query(`INSERT INTO ph_streak_event_history(member_id,cycle_id,group_id,event_key,event_type,streak_number,ph_quantity,status,details)
      VALUES($1::uuid,$2::uuid,$3::uuid,$4,'STREAK_COMPLETED',$5,$6,'COMPLETED',$7::jsonb) ON CONFLICT(event_key) DO NOTHING`,
      [memberId,cycleId,group.id,`streak-group:${group.id}:${next}`,next,Number(group.ph_quantity),JSON.stringify({groupNumber:group.group_number,maxStreakDays:Number(group.max_streak_days||defaultMaxDays||DEFAULT_MAX_GROUP_STREAK_DAYS),qualificationTarget:7})]);
    if (next >= 7) {
      const source = await client.query(
        `SELECT c.id FROM ph_streak_cycle_groups scg
         JOIN ph_streak_daily_cycles c ON c.id=scg.cycle_id
         WHERE scg.group_id=$1::uuid AND scg.success_number=$2
           AND (c.status='COMPLETED' OR (c.status='RESTORATION' AND c.restored_at IS NOT NULL))`,
        [group.id, next - 6]
      );
      if (source.rowCount) {
        const sourceCycleId = source.rows[0].id;
        const sourcePH = await client.query(`SELECT ph_id FROM ph_streak_cycle_group_requests WHERE cycle_id=$1::uuid AND group_id=$2::uuid ORDER BY ph_id`, [sourceCycleId,group.id]);
        for (const row of sourcePH.rows) {
          const existingMaster = await client.query(
            `SELECT metadata->>'masterGhId' AS master_gh_id FROM gh_requests
             WHERE source_ph_id=$1 AND COALESCE(metadata->>'masterGhId','') <> '' LIMIT 1`,
            [row.ph_id]
          );
          const masterGhId = existingMaster.rows[0]?.master_gh_id || generateId('GH');
          for (let installment=1; installment<=3; installment++) {
            let inserted = { rowCount: 0, rows: [] };
            for (let attempt=0; attempt<10; attempt++) {
              const ghId = generateId('GHO');
              try {
                inserted = await client.query(
                  `INSERT INTO gh_requests(id,member_id,member_name,requested_amount,unmatched_balance,status,metadata,gh_type,eligible_at,source_ph_id,source_installment)
                   SELECT $1,p.member_id,p.member_name,10,10,'OPEN',$2::jsonb,'PH_USER',NOW(),p.id,$3
                   FROM ph_requests p WHERE p.id=$4
                   ON CONFLICT(source_ph_id,source_installment) WHERE source_ph_id IS NOT NULL DO NOTHING RETURNING id`,
                  [ghId, JSON.stringify({source:'PH_STREAK',groupId:group.id,groupNumber:Number(group.group_number||0),sourceCycleId,sourceSuccessNumber:next-6,releasedAtSuccess:next,installment,installments:3,receivingWindowHours:24,masterGhId}), installment, row.ph_id]
                );
                break;
              } catch (err) {
                if (err.code !== '23505' || attempt === 9) throw err;
              }
            }
            if (inserted.rowCount) {
              await client.query(
                `INSERT INTO ph_streak_gh_releases(group_id,source_cycle_id,source_ph_id,installment,gh_id)
                 VALUES($1::uuid,$2::uuid,$3,$4,$5) ON CONFLICT(group_id,source_ph_id,installment) DO NOTHING`,
                [group.id,sourceCycleId,row.ph_id,installment,inserted.rows[0].id]
              );
              await client.query(`INSERT INTO ph_streak_event_history(member_id,cycle_id,group_id,event_key,event_type,streak_number,ph_quantity,ph_value,status,details)
                VALUES($1::uuid,$2::uuid,$3::uuid,$4,'GH_ELIGIBLE',$5,1,10,'ELIGIBLE',$6::jsonb) ON CONFLICT(event_key) DO NOTHING`,
                [memberId,sourceCycleId,group.id,`gh-release:${inserted.rows[0].id}`,next,JSON.stringify({ghRequestId:inserted.rows[0].id,masterGhId,sourcePhId:row.ph_id,installment,installments:3})]);
            }
          }
        }
      }
    }
    await completeGroupIfLimitReached(client, { memberId, cycleId, group, next, defaultMaxDays });
  }
  return { tracked:true, completed, required:Number(cycle.commitment_total), cycleCompleted:true, streakAdvanced:true, completionStatus };
}
module.exports = { recordVerifiedPH, getMaxGroupStreakDays, DEFAULT_MAX_GROUP_STREAK_DAYS };
