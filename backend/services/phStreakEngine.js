const { generateId } = require('../idGenerator');

async function recordVerifiedPH(client, { ph, memberId, transactionHash }) {
  const cycleId = String(ph.metadata?.streakCycleId || '');
  if (!cycleId) return { tracked: false };
  const cycleResult = await client.query(
    `SELECT * FROM ph_streak_daily_cycles WHERE id=$1::uuid AND member_id=$2::uuid FOR UPDATE`,
    [cycleId, memberId]
  );
  if (!cycleResult.rowCount) return { tracked: false };
  const cycle = cycleResult.rows[0];
  const streakStatus = await client.query(`SELECT streak_active FROM ph_streak_member_state WHERE member_id=$1::uuid FOR UPDATE`,[memberId]);
  if (!streakStatus.rowCount || streakStatus.rows[0].streak_active === false) return { tracked:true, lapsed:true };
  const activeCycleGroup = await client.query(`SELECT 1 FROM ph_streak_cycle_groups cg JOIN ph_streak_commitment_groups g ON g.id=cg.group_id AND g.status='ACTIVE' WHERE cg.cycle_id=$1::uuid LIMIT 1`,[cycleId]);
  if (!activeCycleGroup.rowCount) return { tracked:true, lapsed:true };
  await client.query(`INSERT INTO ph_streak_event_history(member_id,cycle_id,event_key,event_type,ph_quantity,ph_value,status,transaction_hash,details)
    VALUES($1::uuid,$2::uuid,$3,'PH_COMPLETED',1,$4,'COMPLETED',$5,$6::jsonb) ON CONFLICT(event_key) DO NOTHING`,
    [memberId,cycleId,`ph-completed:${ph.id}`,Number(ph.amount||20),transactionHash||null,JSON.stringify({phRequestId:ph.id})]);
  const marked = await client.query(
    `UPDATE ph_streak_cycle_requests SET completed_at=COALESCE(completed_at,NOW())
     WHERE cycle_id=$1::uuid AND ph_id=$2 AND completed_at IS NULL RETURNING ph_id`,
    [cycleId, ph.id]
  );
  if (!marked.rowCount) return { tracked: true, alreadyCounted: true };
  const count = await client.query(
    `SELECT COUNT(*)::int AS completed FROM ph_streak_cycle_requests
     WHERE cycle_id=$1::uuid AND completed_at IS NOT NULL`, [cycleId]
  );
  const completed = Number(count.rows[0].completed || 0);
  await client.query(`UPDATE ph_streak_daily_cycles SET completed_quantity=$2 WHERE id=$1::uuid`, [cycleId, completed]);
  if (completed < Number(cycle.commitment_total)) return { tracked: true, completed, required: Number(cycle.commitment_total) };
  const finish = await client.query(
    `UPDATE ph_streak_daily_cycles SET status='COMPLETED',completed_at=COALESCE(completed_at,NOW())
     WHERE id=$1::uuid AND status<>'COMPLETED' RETURNING id`, [cycleId]
  );
  if (!finish.rowCount) return { tracked: true, completed, alreadyCompleted: true };

  await client.query(`INSERT INTO ph_streak_member_state(member_id) VALUES($1::uuid) ON CONFLICT(member_id) DO NOTHING`,[memberId]);
  const memberState=await client.query(`SELECT overall_successful_streak_count,last_successful_cycle_date
    FROM ph_streak_member_state WHERE member_id=$1::uuid FOR UPDATE`,[memberId]);
  const lastDate=memberState.rows[0]?.last_successful_cycle_date;
  const cycleDate=String(cycle.cycle_date).slice(0,10);
  const consecutive=lastDate && new Date(`${cycleDate}T00:00:00Z`).getTime()-new Date(`${String(lastDate).slice(0,10)}T00:00:00Z`).getTime()===86400000;
  const overallNext=consecutive?Number(memberState.rows[0].overall_successful_streak_count||0)+1:1;
  await client.query(`UPDATE ph_streak_member_state SET overall_successful_streak_count=$2,last_successful_cycle_date=$3,updated_at=NOW() WHERE member_id=$1::uuid`,[memberId,overallNext,cycle.cycle_date]);
  const groups = await client.query(
    `SELECT g.id,g.group_number,g.ph_quantity,g.successful_streak_count
     FROM ph_streak_cycle_groups cg JOIN ph_streak_commitment_groups g ON g.id=cg.group_id
     WHERE cg.cycle_id=$1::uuid AND g.status='ACTIVE' ORDER BY g.group_number FOR UPDATE OF g`, [cycleId]
  );
  for (const group of groups.rows) {
    const next = Number(group.successful_streak_count) + 1;
    await client.query(`UPDATE ph_streak_commitment_groups SET successful_streak_count=$2,
      qualified_at=CASE WHEN $2>=7 THEN COALESCE(qualified_at,NOW()) ELSE qualified_at END WHERE id=$1::uuid`, [group.id, next]);
    await client.query(`UPDATE ph_streak_cycle_groups SET success_number=$2 WHERE cycle_id=$1::uuid AND group_id=$3::uuid`, [cycleId,next,group.id]);
    await client.query(`INSERT INTO ph_streak_event_history(member_id,cycle_id,group_id,event_key,event_type,streak_number,ph_quantity,status,details)
      VALUES($1::uuid,$2::uuid,$3::uuid,$4,'STREAK_COMPLETED',$5,$6,'COMPLETED',$7::jsonb) ON CONFLICT(event_key) DO NOTHING`,
      [memberId,cycleId,group.id,`streak-group:${group.id}:${next}`,next,Number(group.ph_quantity),JSON.stringify({groupNumber:group.group_number,qualificationTarget:7})]);
    if (next >= 7) {
      const source = await client.query(
        `SELECT c.id FROM ph_streak_cycle_groups scg
         JOIN ph_streak_daily_cycles c ON c.id=scg.cycle_id
         WHERE scg.group_id=$1::uuid AND scg.success_number=$2 AND c.status='COMPLETED'`,
        [group.id, next - 6]
      );
      if (source.rowCount) {
        const sourceCycleId = source.rows[0].id;
        const sourcePH = await client.query(`SELECT ph_id FROM ph_streak_cycle_group_requests WHERE cycle_id=$1::uuid AND group_id=$2::uuid ORDER BY ph_id`, [sourceCycleId,group.id]);
        for (const row of sourcePH.rows) {
          for (let installment=1; installment<=3; installment++) {
            const ghId = generateId('GH');
            const inserted = await client.query(
              `INSERT INTO gh_requests(id,member_id,member_name,requested_amount,unmatched_balance,status,metadata,gh_type,eligible_at,source_ph_id,source_installment)
               SELECT $1,p.member_id,p.member_name,10,10,'OPEN',$2::jsonb,'PH_USER',NOW(),p.id,$3
               FROM ph_requests p WHERE p.id=$4
               ON CONFLICT(source_ph_id,source_installment) WHERE source_ph_id IS NOT NULL DO NOTHING RETURNING id`,
              [ghId, JSON.stringify({source:'PH_STREAK',groupId:group.id,sourceCycleId,sourceSuccessNumber:next-6,releasedAtSuccess:next,installment,installments:3,receivingWindowHours:24}), installment, row.ph_id]
            );
            if (inserted.rowCount) {
              await client.query(
                `INSERT INTO ph_streak_gh_releases(group_id,source_cycle_id,source_ph_id,installment,gh_id)
                 VALUES($1::uuid,$2::uuid,$3,$4,$5) ON CONFLICT(group_id,source_ph_id,installment) DO NOTHING`,
                [group.id,sourceCycleId,row.ph_id,installment,inserted.rows[0].id]
              );
              await client.query(`INSERT INTO ph_streak_event_history(member_id,cycle_id,group_id,event_key,event_type,streak_number,ph_quantity,ph_value,status,details)
                VALUES($1::uuid,$2::uuid,$3::uuid,$4,'GH_ELIGIBLE',$5,1,10,'ELIGIBLE',$6::jsonb) ON CONFLICT(event_key) DO NOTHING`,
                [memberId,sourceCycleId,group.id,`gh-release:${inserted.rows[0].id}`,next,JSON.stringify({ghRequestId:inserted.rows[0].id,sourcePhId:row.ph_id,installment,installments:3})]);
            }
          }
        }
      }
    }
  }
  return { tracked:true, completed, required:Number(cycle.commitment_total), cycleCompleted:true };
}
module.exports = { recordVerifiedPH };
