const { execFile } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const VIDEO_TYPES = new Set(['video/mp4', 'video/webm', 'video/quicktime']);
const STATIC_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const SCALE_FILTER = "scale='if(gt(iw,ih),min(1920,iw),-2)':'if(gt(iw,ih),-2,min(1920,ih))'";

let _hasFfmpegCache = null;

function runExecFile(cmd, args, { timeout = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        return reject(err);
      }
      resolve({ stdout, stderr });
    });
  });
}

async function hasFfmpeg() {
  if (_hasFfmpegCache !== null) return _hasFfmpegCache;
  try {
    await runExecFile('ffmpeg', ['-version'], { timeout: 5000 });
    _hasFfmpegCache = true;
  } catch {
    _hasFfmpegCache = false;
  }
  return _hasFfmpegCache;
}

async function runFfmpegWithLowPriority(args, timeout) {
  if (process.platform === 'linux') {
    try {
      return await runExecFile('nice', ['-n', '19', 'ffmpeg', ...args], { timeout });
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        return runExecFile('ffmpeg', args, { timeout });
      }
      throw err;
    }
  }
  return runExecFile('ffmpeg', args, { timeout });
}

async function moveFileSafe(src, dest) {
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fs.promises.rename(src, dest);
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      await fs.promises.copyFile(src, dest);
      await fs.promises.unlink(src).catch(() => {});
    } else {
      throw err;
    }
  }
  await fs.promises.chmod(dest, 0o600).catch(() => {});
}

async function compressSupportMedia({ inputPath, targetPath, contentType }) {
  const normalizedType = String(contentType || '').split(';')[0].trim().toLowerCase();
  const inputStat = await fs.promises.stat(inputPath);
  const originalSize = Number(inputStat.size || 0);

  if (normalizedType === 'image/gif') {
    await moveFileSafe(inputPath, targetPath);
    return {
      size: originalSize,
      originalSize,
      contentType: normalizedType,
      originalContentType: normalizedType,
      compressed: false
    };
  }

  const ffmpegAvailable = await hasFfmpeg();
  if (!ffmpegAvailable || (!VIDEO_TYPES.has(normalizedType) && !STATIC_IMAGE_TYPES.has(normalizedType))) {
    await moveFileSafe(inputPath, targetPath);
    return {
      size: originalSize,
      originalSize,
      contentType: normalizedType,
      originalContentType: normalizedType,
      compressed: false
    };
  }

  const isVideo = VIDEO_TYPES.has(normalizedType);
  const outExt = isVideo ? 'mp4' : 'jpg';
  const outType = isVideo ? 'video/mp4' : 'image/jpeg';
  const tmpOutPath = `${targetPath}.${crypto.randomBytes(6).toString('hex')}.compressed.${outExt}`;

  const args = isVideo
    ? [
        '-y',
        '-i', inputPath,
        '-vf', SCALE_FILTER,
        '-r', '30',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '24',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
        '-c:a', 'aac',
        '-b:a', '96k',
        '-ac', '2',
        '-threads', '2',
        tmpOutPath
      ]
    : [
        '-y',
        '-i', inputPath,
        '-frames:v', '1',
        '-vf', SCALE_FILTER,
        '-q:v', '3',
        tmpOutPath
      ];

  try {
    await runFfmpegWithLowPriority(args, isVideo ? 180000 : 30000);
    const outStat = await fs.promises.stat(tmpOutPath).catch(() => null);
    const compressedSize = Number(outStat?.size || 0);

    const shouldUseCompressed =
      compressedSize > 0 &&
      (isVideo ? (compressedSize < originalSize || normalizedType !== 'video/mp4') : compressedSize < originalSize);

    if (shouldUseCompressed) {
      await moveFileSafe(tmpOutPath, targetPath);
      await fs.promises.unlink(inputPath).catch(() => {});
      return {
        size: compressedSize,
        originalSize,
        contentType: outType,
        originalContentType: normalizedType,
        compressed: true
      };
    }

    await fs.promises.unlink(tmpOutPath).catch(() => {});
    await moveFileSafe(inputPath, targetPath);
    return {
      size: originalSize,
      originalSize,
      contentType: normalizedType,
      originalContentType: normalizedType,
      compressed: false
    };
  } catch (err) {
    console.warn('[SUPPORT MEDIA] Compression fallback to original:', err?.message || err);
    await fs.promises.unlink(tmpOutPath).catch(() => {});
    await moveFileSafe(inputPath, targetPath);
    return {
      size: originalSize,
      originalSize,
      contentType: normalizedType,
      originalContentType: normalizedType,
      compressed: false
    };
  }
}

module.exports = { compressSupportMedia, hasFfmpeg };
