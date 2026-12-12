'use strict';

const fs = require('fs');
const path = require('path');
const {
  sendJson,
  isValidImageBuffer,
  isValidCachedImageFile,
  streamFileWithRange,
} = require('../httpUtils');

function createMediaRoutes({ mediaCacheDir, mediaTranscoder, logger }) {
  return async function handleMediaRoutes({ req, res, urlObj, pathname, bridge }) {
    // --- MEDIA PROXY & CACHE (FOTO .jpg + VIDEO .avmsg/.mp4 dari MS06) ---
    if (req.method !== 'GET' || pathname !== '/api/media/download') {
      return false;
    }

    const imei = (urlObj.searchParams.get('imei') || '').replace(/[^0-9A-Za-z_-]/g, '');
    const file = path.basename(urlObj.searchParams.get('file') || '');
    const wantPlayable = urlObj.searchParams.get('playable') === '1';
    const wantDownload = urlObj.searchParams.get('download') === '1';

    if (!imei || !file) {
      sendJson(res, 400, { error: 'Missing imei or file query param' }, {}, req);
      return true;
    }
    if (!bridge.trackerMap.has(imei)) {
      sendJson(res, 403, { error: 'FORBIDDEN', message: 'Media bukan milik akun Anda.' }, {}, req);
      return true;
    }

    const deviceCacheDir = path.join(mediaCacheDir, imei);
    fs.mkdirSync(deviceCacheDir, { recursive: true });
    const cachedRawPath = path.join(deviceCacheDir, file);
    const ext = path.extname(file).toLowerCase();
    const isImage = ['.jpg', '.jpeg', '.png'].includes(ext);

    // Jika file gambar di cache rusak/bukan gambar valid, hapus agar diunduh ulang
    if (isImage && fs.existsSync(cachedRawPath) && !isValidCachedImageFile(cachedRawPath, ext)) {
      try {
        fs.unlinkSync(cachedRawPath);
      } catch (_) {}
    }

    if (!fs.existsSync(cachedRawPath) || fs.statSync(cachedRawPath).size === 0) {
      const upstream = await bridge.client.downloadMedia(imei, file);
      if (
        upstream.status !== 200 ||
        upstream.body.length === 0 ||
        (isImage && !isValidImageBuffer(upstream.body, ext))
      ) {
        sendJson(
          res,
          404,
          { error: `Media ${file} belum tersedia di server` },
          { 'Cache-Control': 'no-store, no-cache, must-revalidate' },
          req
        );
        return true;
      }
      fs.writeFileSync(cachedRawPath, upstream.body);
      if (isImage) {
        bridge.markMediaReady(imei, file);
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
      const webMp4Path = cachedRawPath.slice(0, -ext.length) + '.web.mp4';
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

module.exports = { createMediaRoutes };
