const crypto = require('crypto');

function config() {
  const accountId = String(process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucket = String(process.env.R2_BUCKET || '').trim();
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) {
    const error = new Error('Private support file storage is not configured. Set the R2 environment variables before enabling attachments.');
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
function presign(method, key, expires = 900, contentType = '') {
  const c = config();
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const host = `${c.accountId}.r2.cloudflarestorage.com`;
  const path = `/${awsEncode(c.bucket)}/${encodePath(key)}`;
  const scope = `${date}/auto/s3/aws4_request`;
  const params = new URLSearchParams({
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': `${c.accessKeyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host'
  });
  // Leave Content-Disposition unset for GET so browsers can preview supported media inline.
  // Canonicalize query keys/values using AWS SigV4 byte-order rules (not localeCompare).
  const query = canonicalQuery(params);
  const canonicalHeaders = `host:${host}\n`;
  const canonicalRequest = `${method}\n${path}\n${query}\n${canonicalHeaders}\nhost\nUNSIGNED-PAYLOAD`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256(canonicalRequest)}`;
  const signature = hmac(signingKey(c.secretAccessKey, date), stringToSign, 'hex');
  return `${c.endpoint}${path}?${query}&X-Amz-Signature=${signature}`;
}
async function headObject(key) {
  const c = config();
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const date = amzDate.slice(0, 8);
  const host = `${c.accountId}.r2.cloudflarestorage.com`;
  const path = `/${awsEncode(c.bucket)}/${encodePath(key)}`;
  const payloadHash = 'UNSIGNED-PAYLOAD';
  const canonicalHeaders = `host:${host}\nx-amz-content-sha256:${payloadHash}\nx-amz-date:${amzDate}\n`;
  const signedHeaders = 'host;x-amz-content-sha256;x-amz-date';
  const canonicalRequest = `HEAD\n${path}\n\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
  const scope = `${date}/auto/s3/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${amzDate}\n${scope}\n${sha256(canonicalRequest)}`;
  const signature = hmac(signingKey(c.secretAccessKey, date), stringToSign, 'hex');
  const authorization = `AWS4-HMAC-SHA256 Credential=${c.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  const response = await fetch(`${c.endpoint}${path}`, { method: 'HEAD', headers: { Host: host, 'x-amz-date': amzDate, 'x-amz-content-sha256': payloadHash, Authorization: authorization } });
  if (!response.ok) return null;
  return { size: Number(response.headers.get('content-length') || 0), contentType: response.headers.get('content-type') || '' };
}
module.exports = { presign, headObject };
