const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const glyphs = require('./streakCardGlyphs');

const CACHE_MAX_ENTRIES = 40;
const cardCache = new Map();

function getBaseBannerPath() {
  const candidates = [
    path.join(__dirname, '..', 'assets', 'streak-completed-banner.jpg'),
    path.join(__dirname, '..', '..', 'public', 'streak-completed-banner.jpg')
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Streak completed base banner asset not found.');
}

function getCache(key) {
  if (!cardCache.has(key)) return null;
  const val = cardCache.get(key);
  cardCache.delete(key);
  cardCache.set(key, val);
  return val;
}

function setCache(key, buf) {
  if (cardCache.has(key)) cardCache.delete(key);
  cardCache.set(key, buf);
  if (cardCache.size > CACHE_MAX_ENTRIES) {
    const oldest = cardCache.keys().next().value;
    cardCache.delete(oldest);
  }
}

function buildOverlaySvg(dayNumber) {
  const dayStr = String(dayNumber);
  const digitItems = dayStr.split('').map((ch) => glyphs.digits[ch]);
  if (digitItems.some((d) => !d)) {
    throw new Error('Invalid day digits for streak card.');
  }

  const dayGlyph = glyphs.words.Day;
  const streakGlyph = glyphs.words.Streak;

  const digitSpacing = 3.2;
  const totalDigitsW =
    digitItems.reduce((sum, g) => sum + g.width, 0) +
    Math.max(0, digitItems.length - 1) * digitSpacing;

  const flameW = 44;
  const gapFlameToDay = 16;
  const gapDayToNum = 14;
  const gapNumToStreak = 14;

  const contentW =
    flameW +
    gapFlameToDay +
    dayGlyph.width +
    gapDayToNum +
    totalDigitsW +
    gapNumToStreak +
    streakGlyph.width;

  const pillW = Math.max(430, Math.round(contentW + 96));
  const pillH = 64;
  const cx = 640;
  const cy = 521;
  const x0 = cx - pillW / 2;
  const y0 = cy - pillH / 2;
  const notch = 24;

  const outerHex = [
    `${x0 + notch},${y0}`,
    `${x0 + pillW - notch},${y0}`,
    `${x0 + pillW},${cy}`,
    `${x0 + pillW - notch},${y0 + pillH}`,
    `${x0 + notch},${y0 + pillH}`,
    `${x0},${cy}`
  ].join(' ');

  const pad = 7;
  const innerHex = [
    `${x0 + notch + pad * 0.45},${y0 + pad}`,
    `${x0 + pillW - notch - pad * 0.45},${y0 + pad}`,
    `${x0 + pillW - pad},${cy}`,
    `${x0 + pillW - notch - pad * 0.45},${y0 + pillH - pad}`,
    `${x0 + notch + pad * 0.45},${y0 + pillH - pad}`,
    `${x0 + pad},${cy}`
  ].join(' ');

  // Align all text onto one crisp visual baseline centered vertically inside the pill
  const baselineTargetY = cy + 15.5;
  const dayTy = baselineTargetY - dayGlyph.baselineY;
  const numTy = baselineTargetY - digitItems[0].baselineY;
  const streakTy = baselineTargetY - streakGlyph.baselineY;

  let cursorX = cx - contentW / 2;
  const flameX = cursorX - 5;
  const flameY = cy - 26;
  cursorX += flameW + gapFlameToDay;

  const dayTx = cursorX - dayGlyph.minX;
  cursorX += dayGlyph.width + gapDayToNum;

  const digitPaths = [];
  for (const dg of digitItems) {
    const tx = cursorX - dg.minX;
    digitPaths.push(
      `<path transform="translate(${tx.toFixed(2)},${numTy.toFixed(2)})" d="${dg.d}" fill="url(#poDayGold)" fill-rule="evenodd" />`
    );
    cursorX += dg.width + digitSpacing;
  }
  cursorX = cursorX - digitSpacing + gapNumToStreak;

  const streakTx = cursorX - streakGlyph.minX;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs>
    <linearGradient id="poPillStroke" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#38bdf8" />
      <stop offset="48%" stop-color="#c084fc" />
      <stop offset="100%" stop-color="#f472b6" />
    </linearGradient>
    <linearGradient id="poPillFill" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="rgba(26,14,54,0.92)" />
      <stop offset="100%" stop-color="rgba(10,8,26,0.95)" />
    </linearGradient>
    <linearGradient id="poFlameOuter" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#fef08a" />
      <stop offset="45%" stop-color="#fb923c" />
      <stop offset="100%" stop-color="#dc2626" />
    </linearGradient>
    <linearGradient id="poFlameInner" x1="50%" y1="0%" x2="50%" y2="100%">
      <stop offset="0%" stop-color="#ffffff" />
      <stop offset="55%" stop-color="#fde047" />
      <stop offset="100%" stop-color="#f97316" />
    </linearGradient>
    <linearGradient id="poDayGold" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#fff59d" />
      <stop offset="45%" stop-color="#ffe047" />
      <stop offset="100%" stop-color="#ff9800" />
    </linearGradient>
    <filter id="poPillGlow" x="-15%" y="-60%" width="130%" height="220%">
      <feGaussianBlur stdDeviation="8" result="blur1" />
      <feMerge>
        <feMergeNode in="blur1" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
    <filter id="poFlameGlow" x="-40%" y="-40%" width="180%" height="180%">
      <feGaussianBlur stdDeviation="5" result="fblur" />
      <feMerge>
        <feMergeNode in="fblur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
    <filter id="poGoldGlow" x="-25%" y="-40%" width="150%" height="180%">
      <feGaussianBlur stdDeviation="5" result="gblur" />
      <feFlood flood-color="#ffc107" flood-opacity="0.72" result="gcol" />
      <feComposite in="gcol" in2="gblur" operator="in" result="gsoft" />
      <feMerge>
        <feMergeNode in="gsoft" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  </defs>

  <g filter="url(#poPillGlow)">
    <polygon points="${outerHex}" fill="url(#poPillFill)" stroke="url(#poPillStroke)" stroke-width="4.5" stroke-linejoin="round" />
  </g>
  <polygon points="${innerHex}" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="1.3" stroke-linejoin="round" />

  <g transform="translate(${flameX.toFixed(2)},${flameY.toFixed(2)}) scale(0.82)" filter="url(#poFlameGlow)">
    <path d="M34 4c2 11 16 18 16 32 0 12.2-8.2 22-18 22S14 48.2 14 36c0-7.5 4.2-14.2 8.2-18.8-.2 4.8 1.8 7.5 4.2 8.8C26 17.5 29 10.5 34 4z" fill="url(#poFlameOuter)" />
    <path d="M32 24c4.5 5 9 9.6 9 16.5C41 47.4 37 52 32 52s-9-4.6-9-11.5c0-4.2 2.2-7.8 4.4-10.2.2 2.8 1.6 4.4 3.1 4.7-.1-4 .4-7.6 1.5-11z" fill="url(#poFlameInner)" />
  </g>

  <path transform="translate(${dayTx.toFixed(2)},${dayTy.toFixed(2)})" d="${dayGlyph.d}" fill="#ffffff" fill-rule="evenodd" />
  <g filter="url(#poGoldGlow)">
    ${digitPaths.join('\n    ')}
  </g>
  <path transform="translate(${streakTx.toFixed(2)},${streakTy.toFixed(2)})" d="${streakGlyph.d}" fill="#ffffff" fill-rule="evenodd" />
</svg>`;
}

async function generateStreakCardBuffer(dayNumber, { format = 'png' } = {}) {
  const day = Math.floor(Number(dayNumber));
  if (!Number.isInteger(day) || day < 1 || day > 9999) {
    throw Object.assign(new Error('Invalid streak day number.'), { status: 400 });
  }
  const normalizedFormat = String(format || 'png').toLowerCase() === 'jpeg' ? 'jpeg' : 'png';
  const cacheKey = `${day}:${normalizedFormat}`;
  const cached = getCache(cacheKey);
  if (cached) return cached;

  const basePath = getBaseBannerPath();
  const overlaySvg = buildOverlaySvg(day);

  const pipeline = sharp(basePath)
    .resize(1280, 720, { fit: 'cover' })
    .composite([{ input: Buffer.from(overlaySvg), top: 0, left: 0 }]);

  const buffer = normalizedFormat === 'jpeg'
    ? await pipeline.jpeg({ quality: 94, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer()
    : await pipeline.png({ compressionLevel: 6 }).toBuffer();

  setCache(cacheKey, buffer);
  return buffer;
}

module.exports = {
  generateStreakCardBuffer,
  getBaseBannerPath
};
