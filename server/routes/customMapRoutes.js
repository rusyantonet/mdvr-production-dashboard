'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { TRANSPARENT_TILE_PNG, sanitizePathSegment } = require('../customMapEngine');
const {
  sendJson,
  readJsonBody,
  streamChunkToFile,
  safeDecodeURIComponent,
  securityHeaders,
} = require('../httpUtils');

function toPublicCustomMap(m) {
  if (!m) return null;
  const { filePath, ...rest } = m;
  return rest;
}

function createCustomMapRoutes({
  customMapEngine,
  customMapsDir,
  maxFileBytes,
  chunkBytes,
  maxPendingPerUser = 3,
  pendingTtlMs = 30 * 60 * 1000,
  sessionActionRateLimiter = null,
  logger,
}) {
  const uploadTmpDir = path.join(customMapsDir, '_tmp');
  fs.mkdirSync(uploadTmpDir, { recursive: true });
  const effectivePendingTtlMs = Math.max(60 * 1000, Number(pendingTtlMs) || 30 * 60 * 1000);
  const effectiveMaxPendingPerUser = Math.max(1, Number(maxPendingPerUser) || 3);

  // Bersihkan file .part yatim akibat server restart saat upload berjalan
  try {
    const staleCutoff = Date.now() - effectivePendingTtlMs;
    for (const entry of fs.readdirSync(uploadTmpDir)) {
      if (!entry.endsWith('.part')) continue;
      const p = path.join(uploadTmpDir, entry);
      try {
        if (fs.statSync(p).mtimeMs < staleCutoff) fs.rmSync(p, { force: true });
      } catch {}
    }
  } catch {}

  // Active chunked uploads (SEC-11: batas per user + background cleanup berkala)
  const pendingUploads = new Map();
  const cleanupUploads = () => {
    const cutoff = Date.now() - effectivePendingTtlMs;
    for (const [uid, up] of pendingUploads.entries()) {
      if (up.updatedAt < cutoff) {
        pendingUploads.delete(uid);
        try {
          fs.rmSync(up.tempPath, { force: true });
        } catch {}
      }
    }
  };
  const cleanupTimer = setInterval(cleanupUploads, 5 * 60 * 1000);
  if (cleanupTimer.unref) cleanupTimer.unref();

  return async function handleCustomMapRoutes({ req, res, urlObj, pathname, session, scopedDb, bridge }) {
    if (!pathname.startsWith('/api/custom-maps')) return false;

    if (req.method === 'GET' && pathname === '/api/custom-maps') {
      const list = (
        scopedDb ? scopedDb.listCustomMaps() : bridge.workflowDb.listCustomMaps(session.userId)
      ).map(toPublicCustomMap);
      sendJson(res, 200, { count: list.length, data: list }, { 'Cache-Control': 'no-store' }, req);
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/custom-maps/upload/init') {
      cleanupUploads();
      if (sessionActionRateLimiter) {
        const limitCheck = sessionActionRateLimiter.check(
          session.userId,
          'custom_map_upload_init',
          Date.now(),
          10
        );
        if (!limitCheck.allowed) {
          sendJson(
            res,
            429,
            {
              error: 'RATE_LIMITED',
              message: `Terlalu banyak inisiasi upload peta. Coba lagi dalam ${limitCheck.retryAfterSec} detik.`,
              retryAfterSec: limitCheck.retryAfterSec,
            },
            { 'Retry-After': String(limitCheck.retryAfterSec) },
            req
          );
          return true;
        }
      }
      const normUserId = String(session.userId).trim().toLowerCase();
      let activeForUser = 0;
      for (const up of pendingUploads.values()) {
        if (up.userId === normUserId) activeForUser += 1;
      }
      if (activeForUser >= effectiveMaxPendingPerUser) {
        sendJson(
          res,
          429,
          {
            error: 'TOO_MANY_PENDING_UPLOADS',
            message: `Maksimal ${effectiveMaxPendingPerUser} sesi upload GeoTIFF bersamaan per akun. Selesaikan atau batalkan upload aktif terlebih dahulu.`,
          },
          {},
          req
        );
        return true;
      }
      const body = await readJsonBody(req);
      const filename = String(body.filename || '').trim();
      const fileSize = Number(body.fileSize || 0);
      const name = String(body.name || filename.replace(/\.(geo)?tiff?$/i, '') || 'Custom Map')
        .trim()
        .slice(0, 100);
      const opacity = typeof body.opacity === 'number' ? Math.max(0.05, Math.min(1, body.opacity)) : 1;
      const enabled = body.enabled !== false;

      if (!filename || !/\.(tif|tiff|geotiff|gtiff)$/i.test(filename)) {
        sendJson(
          res,
          400,
          { error: 'Format file harus .tif, .tiff, atau .geotiff (GeoTIFF)' },
          {},
          req
        );
        return true;
      }
      if (!Number.isFinite(fileSize) || fileSize <= 0) {
        sendJson(res, 400, { error: 'Ukuran file tidak valid' }, {}, req);
        return true;
      }
      if (fileSize > maxFileBytes) {
        sendJson(
          res,
          413,
          { error: `Ukuran file melebihi batas maksimal (${Math.round(maxFileBytes / 1048576)} MB)` },
          {},
          req
        );
        return true;
      }

      const uploadId = crypto.randomBytes(12).toString('hex');
      const tempPath = path.join(uploadTmpDir, `${uploadId}.part`);
      fs.mkdirSync(uploadTmpDir, { recursive: true });
      fs.writeFileSync(tempPath, Buffer.alloc(0));

      pendingUploads.set(uploadId, {
        uploadId,
        userId: String(session.userId).trim().toLowerCase(),
        filename: filename.slice(0, 200),
        name,
        opacity,
        enabled,
        totalBytes: fileSize,
        receivedBytes: 0,
        tempPath,
        updatedAt: Date.now(),
      });

      sendJson(
        res,
        200,
        { uploadId, chunkSize: chunkBytes, totalBytes: fileSize },
        { 'Cache-Control': 'no-store' },
        req
      );
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/custom-maps/upload/chunk') {
      const uploadId = String(urlObj.searchParams.get('uploadId') || '').trim();
      const offset = Number(urlObj.searchParams.get('offset') || 0);
      const up = pendingUploads.get(uploadId);
      const uid = String(session.userId).trim().toLowerCase();

      if (!up || up.userId !== uid) {
        sendJson(res, 404, { error: 'Sesi upload tidak ditemukan atau telah berakhir' }, {}, req);
        return true;
      }
      if (offset !== up.receivedBytes) {
        sendJson(
          res,
          409,
          { error: `Offset chunk tidak sesuai (diharapkan ${up.receivedBytes}, diterima ${offset})` },
          {},
          req
        );
        return true;
      }

      const maxChunk = Math.max(chunkBytes * 2, 32 * 1024 * 1024);
      const written = await streamChunkToFile(req, up.tempPath, maxChunk);
      up.receivedBytes += written;
      up.updatedAt = Date.now();

      if (up.receivedBytes > maxFileBytes) {
        pendingUploads.delete(uploadId);
        try {
          fs.rmSync(up.tempPath, { force: true });
        } catch {}
        sendJson(res, 413, { error: 'Ukuran file melebihi batas maksimal' }, {}, req);
        return true;
      }

      sendJson(
        res,
        200,
        { uploadId, receivedBytes: up.receivedBytes, totalBytes: up.totalBytes },
        { 'Cache-Control': 'no-store' },
        req
      );
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/custom-maps/upload/complete') {
      const body = await readJsonBody(req);
      const uploadId = String(body.uploadId || '').trim();
      const up = pendingUploads.get(uploadId);
      const uid = String(session.userId).trim().toLowerCase();

      if (!up || up.userId !== uid) {
        sendJson(res, 404, { error: 'Sesi upload tidak ditemukan' }, {}, req);
        return true;
      }
      pendingUploads.delete(uploadId);

      if (up.receivedBytes <= 0 || up.receivedBytes !== up.totalBytes) {
        try {
          fs.rmSync(up.tempPath, { force: true });
        } catch {}
        sendJson(
          res,
          400,
          { error: `File upload tidak lengkap (${up.receivedBytes}/${up.totalBytes} bytes)` },
          {},
          req
        );
        return true;
      }

      try {
        const meta = await customMapEngine.inspectGeoTiff(up.tempPath);
        const mapId = `cm_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
        const userDir = path.join(customMapsDir, sanitizePathSegment(uid));
        fs.mkdirSync(userDir, { recursive: true });
        const finalPath = path.join(userDir, `${mapId}.tif`);
        fs.renameSync(up.tempPath, finalPath);

        const mapPayload = {
          id: mapId,
          userId: uid,
          name: up.name,
          originalFilename: up.filename,
          filePath: finalPath,
          fileSize: meta.fileSize,
          width: meta.width,
          height: meta.height,
          crs: meta.crs,
          bounds: meta.bounds,
          center: meta.center,
          minZoom: meta.minZoom,
          maxZoom: meta.maxZoom,
          overviewCount: meta.overviewCount,
          isTiled: meta.isTiled,
          enabled: up.enabled,
          opacity: up.opacity,
        };
        const saved = scopedDb
          ? scopedDb.createCustomMap(mapPayload)
          : bridge.workflowDb.createCustomMap(mapPayload);

        sendJson(res, 201, { data: toPublicCustomMap(saved) }, { 'Cache-Control': 'no-store' }, req);
        return true;
      } catch (err) {
        try {
          fs.rmSync(up.tempPath, { force: true });
        } catch {}
        sendJson(
          res,
          400,
          { error: err.message || 'Gagal membaca metadata GeoTIFF' },
          { 'Cache-Control': 'no-store' },
          req
        );
        return true;
      }
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/custom-maps/upload/')) {
      const uploadId = safeDecodeURIComponent(
        pathname.slice('/api/custom-maps/upload/'.length),
        'uploadId'
      );
      const up = pendingUploads.get(uploadId);
      const uid = String(session.userId).trim().toLowerCase();
      if (up && up.userId === uid) {
        pendingUploads.delete(uploadId);
        try {
          fs.rmSync(up.tempPath, { force: true });
        } catch {}
      }
      sendJson(res, 200, { cancelled: true }, {}, req);
      return true;
    }

    const customTileMatch =
      req.method === 'GET'
        ? pathname.match(/^\/api\/custom-maps\/([^/]+)\/tiles\/(\d+)\/(\d+)\/(\d+)\.png$/)
        : null;
    if (customTileMatch) {
      const mapId = safeDecodeURIComponent(customTileMatch[1], 'mapId');
      const z = Number(customTileMatch[2]);
      const x = Number(customTileMatch[3]);
      const y = Number(customTileMatch[4]);

      const mapRecord = scopedDb
        ? scopedDb.getCustomMap(mapId)
        : bridge.workflowDb.getCustomMap(mapId, session.userId);
      if (!mapRecord) {
        sendJson(res, 404, { error: 'Custom map tidak ditemukan' }, {}, req);
        return true;
      }
      if (z < 0 || z > 24 || x < 0 || y < 0) {
        res.writeHead(200, {
          ...securityHeaders(req, { isHtml: false }),
          'Content-Type': 'image/png',
          'Cache-Control': 'private, max-age=86400',
        });
        res.end(TRANSPARENT_TILE_PNG);
        return true;
      }

      try {
        const png = await customMapEngine.renderTile(mapRecord, z, x, y);
        if (!png) {
          res.writeHead(200, {
            ...securityHeaders(req, { isHtml: false }),
            'Content-Type': 'image/png',
            'Content-Length': TRANSPARENT_TILE_PNG.length,
            'Cache-Control': 'private, max-age=86400',
          });
          res.end(TRANSPARENT_TILE_PNG);
          return true;
        }
        res.writeHead(200, {
          ...securityHeaders(req, { isHtml: false }),
          'Content-Type': 'image/png',
          'Content-Length': png.length,
          'Cache-Control': 'private, max-age=604800',
        });
        res.end(png);
        return true;
      } catch (err) {
        logger.error('Custom map tile render error', {
          requestId: req.requestId,
          mapId,
          z,
          x,
          y,
          err,
        });
        res.writeHead(200, {
          ...securityHeaders(req, { isHtml: false }),
          'Content-Type': 'image/png',
          'Content-Length': TRANSPARENT_TILE_PNG.length,
          'Cache-Control': 'no-store',
        });
        res.end(TRANSPARENT_TILE_PNG);
        return true;
      }
    }

    if (
      (req.method === 'PATCH' || req.method === 'DELETE') &&
      pathname.startsWith('/api/custom-maps/') &&
      !pathname.includes('/tiles/') &&
      !pathname.includes('/upload/')
    ) {
      const mapId = safeDecodeURIComponent(
        pathname.slice('/api/custom-maps/'.length),
        'mapId'
      );
      if (req.method === 'PATCH') {
        const body = await readJsonBody(req);
        const patch = {
          name: body.name,
          enabled: body.enabled,
          opacity: body.opacity,
          zOrder: body.zOrder,
        };
        const updated = scopedDb
          ? scopedDb.updateCustomMap(mapId, patch)
          : bridge.workflowDb.updateCustomMap(mapId, session.userId, patch);
        if (!updated) {
          sendJson(res, 404, { error: 'Custom map tidak ditemukan' }, {}, req);
          return true;
        }
        sendJson(res, 200, { data: toPublicCustomMap(updated) }, {}, req);
        return true;
      }

      if (req.method === 'DELETE') {
        const deleted = scopedDb
          ? scopedDb.deleteCustomMap(mapId)
          : bridge.workflowDb.deleteCustomMap(mapId, session.userId);
        if (!deleted) {
          sendJson(res, 404, { error: 'Custom map tidak ditemukan' }, {}, req);
          return true;
        }
        await customMapEngine.invalidateMap(deleted.userId, deleted.id);
        try {
          if (deleted.filePath && fs.existsSync(deleted.filePath)) {
            fs.rmSync(deleted.filePath, { force: true });
          }
        } catch {}
        sendJson(res, 200, { deleted: true, id: deleted.id }, {}, req);
        return true;
      }
    }

    return false;
  };
}

module.exports = { createCustomMapRoutes, toPublicCustomMap };
