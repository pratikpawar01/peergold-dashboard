const MONEY_EPSILON = 0.0000005;
const normalizeAmount = value => Math.round((Number(value) + Number.EPSILON) * 1e6) / 1e6;

async function getSettings(client) {
  const result = await client.query("SELECT value FROM app_settings WHERE key='compensation'");
  return result.rows[0]?.value || {
    directRate: 5,
    levelRates: Array(10).fill(0),
    incomeOnIncomeRates: [30, 20, 10],
    levelUnlockDirects: [1,2,3,4,5,6,7,8,9,10],
    enabled: false
  };
}

async function getUplines(client, memberId, limit = 10) {
  const result = await client.query(`
    WITH RECURSIVE uplines AS (
      SELECT m.id,m.full_name,m.referral_code,m.sponsor_code,1 AS generation
      FROM members m WHERE m.id=$1
      UNION ALL
      SELECT parent.id,parent.full_name,parent.referral_code,parent.sponsor_code,u.generation+1
      FROM uplines u JOIN members parent ON parent.referral_code=u.sponsor_code
      WHERE u.generation < $2 AND COALESCE(u.sponsor_code,'')<>''
    )
    SELECT id,full_name,referral_code,sponsor_code,generation
    FROM uplines WHERE generation>1 ORDER BY generation
  `, [memberId, limit + 1]);
  return result.rows.map(row => ({ ...row, generation: Number(row.generation) - 1 }));
}

// Active Direct = active direct referral with at least one PH recorded as completed.
async function activeDirectCount(client, memberId) {
  const result = await client.query(`
    SELECT COUNT(*)::int AS total
    FROM members child
    JOIN members parent ON parent.referral_code=child.sponsor_code
    WHERE parent.id=$1 AND child.status='active'
      AND EXISTS (
        SELECT 1 FROM ph_requests p
        WHERE p.member_id=child.id
          AND (p.payment_sent_at IS NOT NULL OR p.status IN ('Completed','COMPLETED','Payment Sent','SUCCESSFUL'))
      )
  `, [memberId]);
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

async function distributeIncomeOnIncome(client, { earningMemberId, earningAmount, eventKey, sourceReference, sourceMemberName, sourceType, settings }) {
  if (!['DIRECT_INCOME', 'LEVEL_INCOME'].includes(sourceType)) return [];
  const uplines = await getUplines(client, earningMemberId, 3);
  const posted = [];
  for (const upline of uplines) {
    const rate = Number(settings.incomeOnIncomeRates?.[upline.generation - 1] || 0);
    if (rate <= 0) continue;
    const amount = normalizeAmount(Number(earningAmount) * rate / 100);
    if (amount <= MONEY_EPSILON) continue;
    const row = await insertLedger(client, {
      memberId: upline.id,
      sourceType: 'INCOME_ON_INCOME',
      sourceReference,
      amount,
      eventKey: `${eventKey}:IOI:${upline.generation}:${upline.id}`,
      metadata: {
        sourceMemberId: earningMemberId,
        sourceMemberName: sourceMemberName || '',
        sourceIncomeType: sourceType,
        generation: upline.generation,
        baseAmount: normalizeAmount(earningAmount),
        rate,
        calculation: 'actual direct or level income; IOI excluded'
      }
    });
    if (row) posted.push(row);
  }
  return posted;
}

/**
 * Distribute income exactly once when a PH becomes Completed.
 * Must be called inside the same PostgreSQL transaction that marks the PH completed.
 * Ledger contains reward entries only: no synthetic/base PH income rows.
 */
async function recordCompletedPhIncome(client, { phId, memberId, phAmount, memberName = '' }) {
  if (!phId || !memberId || !Number.isFinite(Number(phAmount)) || Number(phAmount) <= 0) {
    throw new Error('A valid completed PH ID, member ID and PH amount are required.');
  }
  const eventKey = `PH:${String(phId)}`;
  const settings = await getSettings(client);
  if (settings.enabled !== true) {
    return { duplicate: false, posted: [], commissionsDisabled: true };
  }

  const uplines = await getUplines(client, memberId, 10);
  const direct = uplines.find(row => row.generation === 1);
  const posted = [];
  const phBase = normalizeAmount(phAmount);

  const postReward = async (recipient, sourceType, rate, metadata) => {
    if (!recipient || !Number.isFinite(rate) || rate <= 0) return;
    const reward = normalizeAmount(phBase * rate / 100);
    if (reward <= MONEY_EPSILON) return;

    const rewardEventKey = `${eventKey}:${sourceType}:${recipient.id}`;
    const row = await insertLedger(client, {
      memberId: recipient.id,
      sourceType,
      sourceReference: String(phId),
      amount: reward,
      eventKey: rewardEventKey,
      metadata: {
        sourceMemberId: memberId,
        sourceMemberName: memberName,
        phId: String(phId),
        phAmount: phBase,
        baseAmount: phBase,
        rate,
        ...metadata
      }
    });
    if (!row) return;
    posted.push(row);

    // IOI is calculated only from the actual Direct/Level reward ledger entry.
    const ioi = await distributeIncomeOnIncome(client, {
      earningMemberId: recipient.id,
      earningAmount: reward,
      eventKey: rewardEventKey,
      sourceReference: String(phId),
      sourceMemberName: memberName,
      sourceType,
      settings
    });
    posted.push(...ioi);
  };

  if (direct) {
    await postReward(direct, 'DIRECT_INCOME', Number(settings.directRate || 0), {
      commissionKind: 'direct',
      generation: 1
    });
  }

  for (const upline of uplines) {
    const level = upline.generation;
    const rate = Number(settings.levelRates?.[level - 1] || 0);
    const required = Number(settings.levelUnlockDirects?.[level - 1] ?? level);
    if (rate <= 0) continue;
    const activeDirects = await activeDirectCount(client, upline.id);
    if (activeDirects >= required) {
      await postReward(upline, 'LEVEL_INCOME', rate, {
        commissionKind: 'level',
        level,
        requiredActiveDirects: required,
        activeDirectsAtCompletion: activeDirects
      });
    }
    // Locked-level income is intentionally not recorded or queued.
  }

  return { duplicate: false, posted, commissionsDisabled: false };
}

module.exports = { recordCompletedPhIncome, getSettings, activeDirectCount };
