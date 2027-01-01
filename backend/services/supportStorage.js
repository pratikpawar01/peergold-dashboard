const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const LOCAL_KEY_RE = /^support\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/i;

function getLocalStorageDir() {
  const dir = String(process.env.SUPPORT_STORAGE_DIR || '').trim();
  return dir ? path.resolve(dir) : '';
}

function isLocalMode() {
  return Boolean(getLocalStorageDir());
}

function getLocalSigningSecret() {
  const secret = String(process.env.SUPPORT_STORAGE_SECRET || process.env.JWT_SECRET || '').trim();
  if (!secret) {
    const error = new Error('Local support storage signing secret is not configured.');
    error.status = 503;
    throw error;
  }
  return secret;
}

function resolveLocalPath(key) {
  const baseDir = getLocalStorageDir();
  if (!baseDir) {
    const error = new Error('Local support storage directory is not configured.');
    error.status = 503;
    throw error;
  }
  const cleanKey = String(key || '').trim();
  if (!LOCAL_KEY_RE.test(cleanKey)) {
    const error = new Error('Invalid support storage object key.');
    error.status = 400;
    throw error;
  }
  const fullPath = path.resolve(baseDir, cleanKey);
  if (!fullPath.startsWith(baseDir + path.sep)) {
    const error = new Error('Invalid support storage path.');
    error.status = 400;
    throw error;
  }
  return fullPath;
}

function signLocalToken({ method, key, expires = 900, contentType = '' }) {
  const payload = Buffer.from(JSON.stringify({
    m: String(method || 'GET').toUpperCase(),
    k: String(key || ''),
    ct: String(contentType || '').toLowerCase(),
    exp: Math.floor(Date.now() / 1000) + Math.max(30, Math.min(3600, Number(expires) || 900))
  }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getLocalSigningSecret()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyLocalToken(token, expectedMethod) {
  const raw = String(token || '').trim();
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  let expectedSig;
  try {
    expectedSig = crypto.createHmac('sha256', getLocalSigningSecret()).update(payloadB64).digest('base64url');
  } catch {
    return null;
  }
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!parsed || parsed.m !== String(expectedMethod || 'GET').toUpperCase()) return null;
  if (!Number.isFinite(Number(parsed.exp)) || Number(parsed.exp) < Math.floor(Date.now() / 1000)) return null;
  if (!LOCAL_KEY_RE.test(String(parsed.k || ''))) return null;
  return { key: parsed.k, contentType: String(parsed.ct || '').toLowerCase() };
}

function config() {
  const accountId = String(process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucket = String(process.env.R2_BUCKET || '').trim();
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    const error = new Error('Private support file storage is not configured. Set SUPPORT_STORAGE_DIR or the R2 environment variables before enabling attachments.');
    error.status = 503;
    throw error;
  }
  return { accountId, accessKeyId, secretAccessKey, bucket, region: 'auto', endpoint: `https://${accountId}.r2.cloudflarestorage.com` };
}
function hmac(key, value, encoding) { return crypto.createHmac('sha256', key).update(value).digest(encoding); }
function signingKey(secret, date) {
  const kDate = hmac(`AWS4${secret}`, date);
  const kRegion = hmac(kDate, 'auto');
  const kService = hmac(kRegion, 's3');
  return hmac(kService, 'aws4_request');
}
function sha256(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function awsEncode(value) {
  return encodeURIComponent(String(value)).replace(/[!'()*]/g, char =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
}
function encodePath(key) {
  return String(key).split('/').map(awsEncode).join('/');
}
function canonicalQuery(params) {
  return [...params.entries()]
    .map(([key, value]) => [awsEncode(key), awsEncode(value)])
    .sort(([aKey, aValue], [bKey, bValue]) =>
      aKey < bKey ? -1 : aKey > bKey ? 1 :
      aValue < bValue ? -1 : aValue > bValue ? 1 : 0
    )
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
}
function presignLocalEndpoint(endpointPath, { method, key, expires = 1800, contentType = '' }) {
  resolveLocalPath(key);
  const token = signLocalToken({ method, key, expires, contentType });
  const base = String(process.env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
  const cleanPath = String(endpointPath || '/api/support/storage/object').startsWith('/')
    ? String(endpointPath)
    : `/${String(endpointPath)}`;
  return `${base}${cleanPath}?token=${encodeURIComponent(token)}`;
}
function presign(method, key, expires = 900, contentType = '') {
  if (isLocalMode()) {
    return presignLocalEndpoint('/api/support/storage/object', { method, key, expires, contentType });
  }
  const c = config();
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const host = `${c.accountId}.r2.cloudflarestorage.com`;
  const pathStr = `/${awsEncode(c.bucket)}/${encodePath(key)}`;
  const scope = `${date}/auto/s3/aws4_request`;
  const params = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${c.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host'
  });
  const query = canonicalQuery(params);
  const canonicalHeaders = `host:${host}\n`;
  const canonicalRequest = `${method}\n${pathStr}\n${query}\n${canonicalHeaders}\nhost\nUNSIGNED-PAYLOAD`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256(canonicalRequest)}`;
  const signature = hmac(signingKey(c.secretAccessKey, date), stringToSign, 'hex');
  return `${c.endpoint}${pathStr}?${query}&X-Amz-Signature=${signature}`;
}
async function headObject(key) {
  if (isLocalMode()) {
    let fullPath;
    try { fullPath = resolveLocalPath(key); } catch { return null; }
    try {
      const stat = await fs.promises.stat(fullPath);
      if (!stat.isFile()) return null;
      let meta = null;
      try {
        meta = JSON.parse(await fs.promises.readFile(`${fullPath}.meta.json`, 'utf8'));
      } catch { /* metadata optional */ }
      const contentType = String(meta?.contentType || '');
      return {
        size: Number(stat.size || 0),
        contentType,
        originalSize: Number(meta?.originalSize || stat.size || 0),
        originalContentType: String(meta?.originalContentType || contentType || ''),
        compressed: Boolean(meta?.compressed),
        uploadedAt: meta?.uploadedAt || stat.mtime.toISOString()
      };
    } catch {
      return null;
    }
  }
  const c = config();
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const host = `${c.accountId}.r2.cloudflarestorage.com`;
  const pathStr = `/${awsEncode(c.bucket)}/${encodePath(key)}`;
  const payloadHash = 'UNSIGNED-PAYLOAD';
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = `HEAD\n${pathStr}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const scope = `${date}/auto/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256(canonicalRequest)}`;
  const signature = hmac(signingKey(c.secretAccessKey, date), stringToSign, 'hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${c.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const response = await fetch(`${c.endpoint}${pathStr}`, { method: 'HEAD', headers: { Host: host, 'x-amz-date': amzDate, 'x-amz-content-sha256': payloadHash, Authorization: authorization } });
  if (!response.ok) return null;
  return { size: Number(response.headers.get('content-length') || 0), contentType: response.headers.get('content-type') || '' };
}
async function cleanupExpiredLocalMedia({ maxAgeDays = 7, maxTempAgeHours = 2 } = {}) {
  if (!isLocalMode()) {
    return { skipped: true, deletedFiles: 0, deletedTemp: 0, freedBytes: 0, maxAgeDays };
  }
  const baseDir = getLocalStorageDir();
  const supportRoot = path.join(baseDir, 'support');
  const now = Date.now();
  const maxAgeMs = Math.max(1, Number(maxAgeDays) || 7) * 86400 * 1000;
  const maxTempMs = Math.max(0.25, Number(maxTempAgeHours) || 2) * 3600 * 1000;

  let deletedFiles = 0;
  let deletedTemp = 0;
  let freedBytes = 0;

  let memberDirs = [];
  try {
    memberDirs = await fs.promises.readdir(supportRoot, { withFileTypes: true });
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { deletedFiles: 0, deletedTemp: 0, freedBytes: 0, maxAgeDays };
    }
    throw err;
  }

  for (const dirEntry of memberDirs) {
    if (!dirEntry.isDirectory()) continue;
    const memberPath = path.join(supportRoot, dirEntry.name);
    let entries = [];
    try {
      entries = await fs.promises.readdir(memberPath, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(memberPath, entry.name);
      if (entry.isDirectory() && entry.name.endsWith('.parts')) {
        try {
          const st = await fs.promises.stat(fullPath);
          if (now - st.mtimeMs > maxTempMs) {
            await fs.promises.rm(fullPath, { recursive: true, force: true });
            deletedTemp++;
          }
        } catch { /* ignore */ }
        continue;
      }
      if (!entry.isFile()) continue;
      if (entry.name.endsWith('.tmp')) {
        try {
          const st = await fs.promises.stat(fullPath);
          if (now - st.mtimeMs > maxTempMs) {
            await fs.promises.unlink(fullPath).catch(() => {});
            freedBytes += Number(st.size || 0);
            deletedTemp++;
          }
        } catch { /* ignore */ }
        continue;
      }
      if (entry.name.endsWith('.meta.json')) {
        const targetFile = fullPath.slice(0, -'.meta.json'.length);
        const exists = await fs.promises.stat(targetFile).then(s => s.isFile()).catch(() => false);
        if (!exists) {
          await fs.promises.unlink(fullPath).catch(() => {});
          deletedTemp++;
        }
        continue;
      }

      try {
        const st = await fs.promises.stat(fullPath);
        let uploadedAtMs = st.mtimeMs;
        try {
          const meta = JSON.parse(await fs.promises.readFile(`${fullPath}.meta.json`, 'utf8'));
          const parsedTime = Date.parse(meta?.uploadedAt || '');
          if (Number.isFinite(parsedTime)) uploadedAtMs = parsedTime;
        } catch { /* fallback to mtime */ }
        if (now - uploadedAtMs > maxAgeMs) {
          await fs.promises.unlink(fullPath).catch(() => {});
          await fs.promises.unlink(`${fullPath}.meta.json`).catch(() => {});
          freedBytes += Number(st.size || 0);
          deletedFiles++;
        }
      } catch { /* ignore */ }
    }

    try {
      const remaining = await fs.promises.readdir(memberPath);
      if (!remaining.length) await fs.promises.rmdir(memberPath);
    } catch { /* ignore */ }
  }

  return { deletedFiles, deletedTemp, freedBytes, maxAgeDays };
}

module.exports = { presign, presignLocalEndpoint, headObject, cleanupExpiredLocalMedia, isLocalMode, resolveLocalPath, verifyLocalToken };
