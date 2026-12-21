const PIN_WALLET_SETTINGS_KEY = "pin_wallet_management";
async function readPinWalletSettings(db) {
  const result = await db.query("SELECT value FROM app_settings WHERE key=$1", [PIN_WALLET_SETTINGS_KEY]);
  const saved = result.rows[0]?.value || {};
  const slots = Array.from({ length: 10 }, (_, i) => {
    const item = Array.isArray(saved.slots) ? saved.slots.find((x) => Number(x.slot) === i + 1) : null;
    return { slot: i + 1, address: String(item?.address || ""), updatedAt: item?.updatedAt || null };
  });
  const startedAt = saved.rotationStartedAt || new Date().toISOString();
  const elapsed = Math.max(0, Date.now() - new Date(startedAt).getTime());
  const rotationIndex = Math.floor(elapsed / (4 * 60 * 60 * 1000)) % 10;
  let activeSlot = null;
  for (let offset = 0; offset < 10; offset++) {
    const candidate = slots[(rotationIndex + offset) % 10];
    if (/^0x[a-fA-F0-9]{40}$/.test(candidate.address)) { activeSlot = candidate; break; }
  }
  const nextRotationAt = new Date(new Date(startedAt).getTime() +
    (Math.floor(elapsed / (4 * 60 * 60 * 1000)) + 1) * 4 * 60 * 60 * 1000).toISOString();
  return { slots, rotationStartedAt: startedAt, activeSlot: activeSlot?.slot || null,
    activeAddress: activeSlot?.address || "", nextRotationAt, rotationHours: 4 };
}
async function getActivePinWallet(db) {
  const settings = await readPinWalletSettings(db);
  if (!settings.activeAddress) {
    throw Object.assign(new Error("No valid receiving address is configured in PIN Wallet Management."), { status: 503 });
  }
  return { address: settings.activeAddress, slot: settings.activeSlot, nextRotationAt: settings.nextRotationAt };
}
module.exports = { readPinWalletSettings, getActivePinWallet };
