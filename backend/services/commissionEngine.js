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
      WHERE u.generation < $2 AND u.sponsor_code<>''
    )
    SELECT id,full_name,referral_code,sponsor_code,generation
    FROM uplines WHERE generation>1 ORDER BY generation
  `, [memberId, limit + 1]);
  return result.rows.map(row => ({ ...row, generation: Number(row.generation) - 1 }));
}

async function activeDirectCount(client, memberId) {
  const result = await client.query(`SELECT COUNT(*)::int AS total FROM members child JOIN members parent ON parent.referral_code=child.sponsor_code WHERE parent.id=$1 AND child.status='active'`, [memberId]);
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
  if (sourceType === 'INCOME_ON_INCOME' || !settings.enabled) return [];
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
        calculation: 'eligible income credit; IOI entries excluded'
      }
    });
    if (row) posted.push(row);
  }
  return posted;
}

/**
 * Record an eligible income event and distribute its three independent commission types.
 * Call inside the same PostgreSQL transaction as the business event that earned the income.
 * The business workflow must pass a stable eventKey and the real credited amount.
 */
async function recordIncomeEvent(client, {
  memberId,
  amount,
  eventKey,
  sourceType = 'WORKING_INCOME',
  sourceReference = eventKey,
  purchaseAmount = 0,
  metadata = {}
}) {
  if (!memberId || !eventKey || String(eventKey).length > 100 || !Number.isFinite(Number(amount)) || Number(amount) <= 0) {
    throw new Error('memberId, stable eventKey and positive income amount are required.');
  }
  const settings = await getSettings(client);
  const baseType = String(sourceType).toUpperCase();
  const base = await insertLedger(client, {
    memberId, sourceType: baseType, sourceReference, amount,
    eventKey: `${eventKey}:BASE`,
    metadata: { ...metadata, eventType: baseType, baseIncome: true }
  });
  if (!base) return { duplicate: true, posted: [] };
  const posted = [base];
  if (!settings.enabled) return { duplicate: false, posted, commissionsDisabled: true };

  const uplines = await getUplines(client, memberId, 10);
  const direct = uplines.find(row => row.generation === 1);
  const purchaseBase = normalizeAmount(purchaseAmount);
  const postCommission = async (recipient, type, rate, extra) => {
    if (!recipient || rate <= 0 || purchaseBase <= 0) return;
    const commission = normalizeAmount(purchaseBase * rate / 100);
    const row = await insertLedger(client, {
      memberId: recipient.id,
      sourceType: type,
      sourceReference,
      amount: commission,
      eventKey: `${eventKey}:${type}:${recipient.id}`,
      metadata: { sourceMemberId: memberId, sourceMemberName: metadata.memberName || '', baseAmount: purchaseBase, rate, ...extra }
    });
    if (row) {
      posted.push(row);
      const ioi = await distributeIncomeOnIncome(client, {
        earningMemberId: recipient.id, earningAmount: commission,
        eventKey: `${eventKey}:${type}:${recipient.id}`,
        sourceReference, sourceMemberName: metadata.memberName || '',
        sourceType: type, settings
      });
      posted.push(...ioi);
    }
  };

  // Direct commission and level commissions are separate entries by design.
  if (baseType !== 'INCOME_ON_INCOME' && direct) await postCommission(direct, 'DIRECT_INCOME', Number(settings.directRate || 0), { commissionKind: 'direct' });
  if (baseType !== 'INCOME_ON_INCOME') for (const upline of uplines) {
    const level = upline.generation;
    const rate = Number(settings.levelRates?.[level - 1] || 0);
    const required = Number(settings.levelUnlockDirects?.[level - 1] ?? level);
    if (await activeDirectCount(client, upline.id) >= required) {
      await postCommission(upline, 'LEVEL_INCOME', rate, { level, requiredActiveDirects: required });
    }
  }
  // Income on Income applies to every eligible base income credit, but never to itself.
  posted.push(...await distributeIncomeOnIncome(client, {
    earningMemberId: memberId, earningAmount: Number(amount), eventKey,
    sourceReference, sourceMemberName: metadata.memberName || '', sourceType: baseType, settings
  }));
  return { duplicate: false, posted, commissionsDisabled: false };
}

module.exports = { recordIncomeEvent, getSettings };
