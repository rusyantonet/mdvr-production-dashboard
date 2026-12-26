'use strict';

const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const {
  sendJson,
  isValidImageBuffer,
  isValidCachedImageFile,
  streamFileWithRange,
} = require('../httpUtils');

const ALLOWED_MEDIA_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.mp4',
  '.avmsg',
  '.avi',
  '.h264',
]);

function isWithinDirectory(targetPath, rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget.startsWith(resolvedRoot + path.sep);
}

function createMediaRoutes({
  mediaCacheDir,
  mediaTranscoder,
  sessionActionRateLimiter = null,
  maxConcurrentUpstreamDownloads = 4,
  logger,
}) {
  // PERF-BE-02: Single-flight lock Map per "imei:file" mencegah download paralel ganda & file korup
  const inFlightDownloads = new Map();
  // QA-04: Batasi unduhan upstream paralel ke MS06 (mencegah burst 24 thumbnail HTTP/2 memicu ETIMEDOUT)
  const maxUpstreamConcurrent = Math.max(1, Number(maxConcurrentUpstreamDownloads) || 4);
  let activeUpstreamDownloads = 0;
  const upstreamWaitQueue = [];

  async function withUpstreamDownloadSlot(fn) {
    if (activeUpstreamDownloads >= maxUpstreamConcurrent) {
      await new Promise((resolve) => upstreamWaitQueue.push(resolve));
    }
    activeUpstreamDownloads += 1;
    try {
      return await fn();
    } finally {
      activeUpstreamDownloads -= 1;
      const next = upstreamWaitQueue.shift();
      if (next) next();
    }
  }

  async function ensureMediaCached({ bridge, imei, file, ext, isImage, deviceCacheDir, cachedRawPath }) {
    const cacheKey = `${imei}:${file}`;
    if (inFlightDownloads.has(cacheKey)) {
      return inFlightDownloads.get(cacheKey);
    }

    const job = withUpstreamDownloadSlot(async () => {
      await fsp.mkdir(deviceCacheDir, { recursive: true });
      const tmpPath = path.resolve(
        deviceCacheDir,
        `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`
      );
      if (!isWithinDirectory(tmpPath, deviceCacheDir)) {
        return { ok: false, status: 400 };
      }

      try {
        if (typeof bridge.client.downloadMediaToFile === 'function') {
          // PERF-BE-02: Streaming langsung ke file .tmp di disk tanpa buffering seluruh video di RAM
          const res = await bridge.client.downloadMediaToFile(imei, file, tmpPath);
          if (res.status !== 200 || res.bytes <= 0) {
            try {
              await fsp.unlink(tmpPath);
            } catch {}
            return { ok: false, status: 404 };
          }
          if (isImage && !isValidCachedImageFile(tmpPath, ext)) {
            try {
              await fsp.unlink(tmpPath);
            } catch {}
            return { ok: false, status: 404 };
          }
          await fsp.rename(tmpPath, cachedRawPath);
        } else {
          // Fallback kompatibilitas untuk mock client yang hanya menyediakan downloadMedia()
          const upstream = await bridge.client.downloadMedia(imei, file);
          if (
            upstream.status !== 200 ||
            !upstream.body ||
            upstream.body.length === 0 ||
            (isImage && !isValidImageBuffer(upstream.body, ext))
          ) {
            return { ok: false, status: 404 };
          }
          await fsp.writeFile(tmpPath, upstream.body);
          await fsp.rename(tmpPath, cachedRawPath);
        }

        if (isImage && typeof bridge.markMediaReady === 'function') {
          bridge.markMediaReady(imei, file);
        }
        return { ok: true, status: 200 };
      } catch (err) {
        try {
          await fsp.unlink(tmpPath);
        } catch {}
        throw err;
      }
    })
      .finally(() => {
        inFlightDownloads.delete(cacheKey);
      });

    inFlightDownloads.set(cacheKey, job);
    return job;
  }

  return async function handleMediaRoutes({ req, res, urlObj, pathname, session, bridge }) {
    // --- MEDIA PROXY & CACHE (FOTO .jpg + VIDEO .avmsg/.mp4 dari MS06) ---
    if (req.method !== 'GET' || pathname !== '/api/media/download') {
      return false;
    }

    const imei = (urlObj.searchParams.get('imei') || '').replace(/[^0-9A-Za-z_-]/g, '');
    const rawFileParam = String(urlObj.searchParams.get('file') || '').trim();
    const file = path.basename(rawFileParam);
    const wantPlayable = urlObj.searchParams.get('playable') === '1';
    const wantDownload = urlObj.searchParams.get('download') === '1';

    if (!imei || !file || file === '.' || file === '..' || file !== rawFileParam) {
      sendJson(res, 400, { error: 'Parameter imei atau file tidak valid.' }, {}, req);
      return true;
    }

    // SEC-06: Whitelist ekstensi file media resmi MDVR/MS06 (tolak file tanpa ekstensi/berbahaya)
    const ext = path.extname(file).toLowerCase();
    if (!ext || !ALLOWED_MEDIA_EXTENSIONS.has(ext)) {
      sendJson(
        res,
        400,
        { error: 'INVALID_MEDIA_EXTENSION', message: 'Format ekstensi file media tidak diizinkan.' },
        {},
        req
      );
      return true;
    }

    if (!bridge.trackerMap.has(imei)) {
      sendJson(res, 403, { error: 'FORBIDDEN', message: 'Media bukan milik akun Anda.' }, {}, req);
      return true;
    }

    const deviceCacheDir = path.resolve(mediaCacheDir, imei);
    if (!isWithinDirectory(deviceCacheDir, mediaCacheDir)) {
      sendJson(res, 400, { error: 'Path cache media tidak valid.' }, {}, req);
      return true;
    }
    const cachedRawPath = path.resolve(deviceCacheDir, file);
    if (!isWithinDirectory(cachedRawPath, deviceCacheDir)) {
      sendJson(res, 400, { error: 'Path file media tidak valid.' }, {}, req);
      return true;
    }
    const isImage = ['.jpg', '.jpeg', '.png'].includes(ext);

    // Jika file gambar di cache rusak/bukan gambar valid, hapus agar diunduh ulang
    if (isImage && fs.existsSync(cachedRawPath) && !isValidCachedImageFile(cachedRawPath, ext)) {
      try {
        await fsp.unlink(cachedRawPath);
      } catch (_) {}
    }

    let hasValidCached = false;
    try {
      const st = await fsp.stat(cachedRawPath);
      hasValidCached = st.isFile() && st.size > 0;
    } catch {
      hasValidCached = false;
    }

    if (!hasValidCached) {
      const dl = await ensureMediaCached({
        bridge,
        imei,
        file,
        ext,
        isImage,
        deviceCacheDir,
        cachedRawPath,
      });
      if (!dl.ok) {
        sendJson(
          res,
          dl.status === 400 ? 400 : 404,
          { error: `Media ${file} belum tersedia di server` },
          { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
          req
        );
        return true;
      }
    }

    if (isImage) {
      streamFileWithRange(
        req,
        res,
        cachedRawPath,
        ext === '.png' ? 'image/png' : 'image/jpeg',
        wantDownload ? file : null,
        logger
      );
      return true;
    }

    if (wantPlayable && !wantDownload) {
      // SEC-06: Gunakan path.basename(file, ext) agar tidak pernah slice(0, -0) menulis ke root filesystem
      const safeStem = path.basename(file, ext);
      const webMp4Path = path.resolve(deviceCacheDir, `${safeStem}.web.mp4`);
      if (!isWithinDirectory(webMp4Path, deviceCacheDir)) {
        sendJson(res, 400, { error: 'Path hasil transcode tidak valid.' }, {}, req);
        return true;
      }
      if (!fs.existsSync(webMp4Path) && sessionActionRateLimiter && session) {
        const limitCheck = sessionActionRateLimiter.check(
          session.userId,
          'media_transcode',
          Date.now(),
          15
        );
        if (!limitCheck.allowed) {
          sendJson(
            res,
            429,
            {
              error: 'RATE_LIMITED',
              message: `Permintaan konversi video terlalu cepat. Coba lagi dalam ${limitCheck.retryAfterSec} detik.`,
              retryAfterSec: limitCheck.retryAfterSec,
            },
            { 'Retry-After': String(limitCheck.retryAfterSec) },
            req
          );
          return true;
        }
      }
      const transcoded = await mediaTranscoder.transcodeForBrowser(cachedRawPath, webMp4Path);
      if (transcoded && fs.existsSync(webMp4Path)) {
        streamFileWithRange(req, res, webMp4Path, 'video/mp4', null, logger);
        return true;
      }
      if (ext === '.mp4') {
        streamFileWithRange(req, res, cachedRawPath, 'video/mp4', null, logger);
        return true;
      }
      sendJson(
        res,
        415,
        {
          error: 'UNPLAYABLE_PROPRIETARY_VIDEO',
          message: 'Format .avmsg proprietary MDVR tidak dapat diputar langsung; silakan unduh file.',
        },
        {},
        req
      );
      return true;
    }

    streamFileWithRange(
      req,
      res,
      cachedRawPath,
      ext === '.mp4' ? 'video/mp4' : 'application/octet-stream',
      wantDownload ? file : null,
      logger
    );
    return true;
  };
}

module.exports = { createMediaRoutes, ALLOWED_MEDIA_EXTENSIONS };
