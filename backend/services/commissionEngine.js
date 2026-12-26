const MONEY_EPSILON = 0.0000005;
const normalizeAmount = value => Math.round((Number(value) + Number.EPSILON) * 1e6) / 1e6;

async function getSettings(client) {
  const result = await client.query("SELECT value FROM app_settings WHERE key='compensation'");
  return result.rows[0]?.value || {
    levelAmounts: Array(10).fill(0.5),
    levelUnlockDirects: Array.from({ length: 10 }, (_, index) => index + 1),
    enabled: true
  };
}

async function getUplines(client, memberId, limit = 10) {
  const result = await client.query(`
    WITH RECURSIVE uplines AS (
      SELECT m.id,m.full_name,m.referral_code,m.sponsor_code,m.status,1 AS generation
      FROM members m WHERE m.id=$1
      UNION ALL
      SELECT parent.id,parent.full_name,parent.referral_code,parent.sponsor_code,parent.status,u.generation+1
      FROM uplines u JOIN members parent ON parent.referral_code=u.sponsor_code
      WHERE u.generation < $2 AND COALESCE(u.sponsor_code,'')<>''
    )
    SELECT id,full_name,referral_code,sponsor_code,status,generation
    FROM uplines WHERE generation>1 AND status='active' ORDER BY generation
  `, [memberId, limit + 1]);
  return result.rows.map(row => ({ ...row, generation: Number(row.generation) - 1 }));
}

// A direct becomes permanently qualified on their first successfully completed PH.
// The qualification row is written in the same transaction as PH completion.
async function recordDirectQualification(client, memberId, phId, asOf = null) {
  const direct = await client.query(`
    SELECT id, sponsor_code, status FROM members WHERE id=$1 FOR UPDATE
  `, [memberId]);
  const row = direct.rows[0];
  if (!row || row.status !== 'active' || !row.sponsor_code) return null;
  const sponsor = await client.query(
    `SELECT id FROM members WHERE referral_code=$1 AND status='active' LIMIT 1`,
    [row.sponsor_code]
  );
  if (!sponsor.rowCount) return null;
  const inserted = await client.query(`
    INSERT INTO member_direct_qualifications(sponsor_member_id,direct_member_id,first_ph_id,qualified_at)
    VALUES($1,$2,$3,COALESCE($4::timestamptz,NOW()))
    ON CONFLICT(direct_member_id) DO NOTHING
    RETURNING sponsor_member_id,direct_member_id,qualified_at
  `, [sponsor.rows[0].id, memberId, String(phId), asOf]);
  return inserted.rows[0] || null;
}

// Count unique direct members who have qualified by completing their first PH.
// Qualification is permanent after it is recorded.
async function activeDirectCount(client, memberId, asOf = null) {
  const result = await client.query(`
    SELECT COUNT(*)::int AS total
    FROM member_direct_qualifications
    WHERE sponsor_member_id=$1 AND ($2::timestamptz IS NULL OR qualified_at<=$2::timestamptz)
  `, [memberId, asOf]);
  return Number(result.rows[0]?.total || 0);
}

async function insertLedger(client, { memberId, sourceType, sourceReference, amount, eventKey, metadata }) {
  const value = normalizeAmount(amount);
  if (value <= MONEY_EPSILON) return null;
  const result = await client.query(`
    INSERT INTO member_income_ledger(member_id,source_type,source_reference,amount,status,event_key,metadata)
    VALUES($1,$2,$3,$4,'unclaimed',$5,$6::jsonb)
    ON CONFLICT(event_key) WHERE event_key IS NOT NULL DO NOTHING
    RETURNING id,member_id,source_type,amount,event_key
  `, [memberId, sourceType, sourceReference || null, value, eventKey, JSON.stringify(metadata || {})]);
  return result.rows[0] || null;
}

/**
 * Post Level Income exactly once when a PH becomes Completed.
 * Must be called inside the same PostgreSQL transaction that marks the PH completed.
 * Direct Income and Income on Income generation have been retired.
 */
async function recordCompletedPhIncome(client, { phId, memberId, phAmount, memberName = '', asOf = null }) {
  if (!phId || !memberId || !Number.isFinite(Number(phAmount)) || Number(phAmount) <= 0) {
    throw new Error('A valid completed PH ID, member ID and PH amount are required.');
  }
  const eventKey = `PH:${String(phId)}`;
  await recordDirectQualification(client, memberId, phId, asOf);
  const settings = await getSettings(client);
  if (settings && settings.enabled === false) {
    return [];
  }
  const levelAmounts = Array.isArray(settings.levelAmounts) && settings.levelAmounts.length === 10
    ? settings.levelAmounts.map(normalizeAmount)
    : Array(10).fill(0.5);
  const poolTotal = normalizeAmount(levelAmounts.reduce((sum, amount) => sum + amount, 0));
  if (Math.abs(poolTotal - 5) > 0.000001) {
    throw new Error('Level Income distribution must total exactly 5.00 USDT across 10 generations.');
  }

  const uplines = await getUplines(client, memberId, 10);
  const posted = [];
  const phBase = normalizeAmount(phAmount);

  for (const upline of uplines) {
    const level = upline.generation;
    const reward = Number(levelAmounts[level - 1] || 0);
    const required = level;
    if (reward <= MONEY_EPSILON) continue;

    const activeDirects = await activeDirectCount(client, upline.id, asOf);
    if (activeDirects < required) continue;

    const row = await insertLedger(client, {
      memberId: upline.id,
      sourceType: 'LEVEL_INCOME',
      sourceReference: String(phId),
      amount: reward,
      eventKey: `${eventKey}:LEVEL_INCOME:${upline.id}`,
      metadata: {
        sourceMemberId: memberId,
        sourceMemberName: memberName,
        phId: String(phId),
        phAmount: phBase,
        baseAmount: phBase,
        levelAmount: reward,
        distributionPool: 5,
        commissionKind: 'level',
        level,
        requiredActiveDirects: required,
        qualificationRule: 'progressive_unique_directs',
        activeDirectsAtCompletion: activeDirects
      }
    });
    if (row) posted.push(row);
  }

  return { duplicate: false, posted };
}

module.exports = { recordCompletedPhIncome, getSettings, activeDirectCount, recordDirectQualification };
