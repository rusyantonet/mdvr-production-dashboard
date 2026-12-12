'use strict';

const fs = require('fs');
const os = require('os');

function getLocalIPv4s() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal) {
        out.push({ interface: name, address: item.address });
      }
    }
  }
  return out;
}

function corsHeaders(reqOrExtra = {}, maybeExtra) {
  const isReq = reqOrExtra && typeof reqOrExtra === 'object' && 'headers' in reqOrExtra;
  const req = isReq ? reqOrExtra : null;
  const extra = isReq ? maybeExtra || {} : reqOrExtra || {};
  const origin = req?.headers?.origin;
  const base = origin
    ? {
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        Vary: 'Origin',
      }
    : { 'Access-Control-Allow-Origin': '*' };
  return {
    ...base,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Expose-Headers': 'X-Request-Id, Retry-After, X-RateLimit-Remaining',
    ...extra,
  };
}

function sendJson(res, statusCode, payload, extraHeaders = {}, req = null) {
  const requestId = req?.requestId || res.getHeader?.('X-Request-Id') || null;
  const headers = corsHeaders(req, {
    'Content-Type': 'application/json; charset=utf-8',
    ...(requestId ? { 'X-Request-Id': String(requestId) } : {}),
    ...extraHeaders,
  });
  let bodyPayload = payload;
  if (
    statusCode >= 400 &&
    requestId &&
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload) &&
    payload.requestId === undefined
  ) {
    bodyPayload = { ...payload, requestId: String(requestId) };
  }
  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(bodyPayload));
}

function isValidImageBuffer(buf, ext) {
  if (!Buffer.isBuffer(buf) || buf.length < 32) return false;
  if (ext === '.jpg' || ext === '.jpeg') {
    return buf[0] === 0xff && buf[1] === 0xd8;
  }
  if (ext === '.png') {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  return true;
}

function isValidCachedImageFile(filePath, ext) {
  try {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (stat.size < 32) return false;
    const fd = fs.openSync(filePath, 'r');
    try {
      const head = Buffer.alloc(32);
      const read = fs.readSync(fd, head, 0, 32, 0);
      return isValidImageBuffer(head.subarray(0, read), ext);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function readJsonBody(req, maxBytes = 64 * 1024, timeoutMs = 0) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let settled = false;
    const chunks = [];
    let timer = null;

    const fail = (message, statusCode) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      const err = new Error(message);
      if (statusCode) err.statusCode = statusCode;
      reject(err);
    };

    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        fail('REQUEST_TIMEOUT', 408);
        try {
          req.destroy();
        } catch (_) {}
      }, timeoutMs);
    }

    req.on('data', (c) => {
      if (settled) return;
      size += c.length;
      if (size > maxBytes) {
        fail('PAYLOAD_TOO_LARGE', 413);
        try {
          req.destroy();
        } catch (_) {}
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        const err = new Error('INVALID_JSON');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(err);
    });
  });
}

function pipeFileSafe(filePath, res, streamOpts = undefined, logger = null) {
  const rs = fs.createReadStream(filePath, streamOpts);
  rs.on('error', (err) => {
    if (logger) logger.warn('File stream error', { filePath, err });
    else console.error('[STREAM ERROR]', filePath, err.message);
    if (!res.headersSent) {
      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'File tidak ditemukan atau sedang diperbarui' }));
    } else {
      res.destroy();
    }
  });
  res.on('close', () => {
    if (!rs.destroyed) rs.destroy();
  });
  rs.pipe(res);
}

function streamFileWithRange(req, res, filePath, contentType, downloadFilename = null, logger = null) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return sendJson(res, 404, { error: 'File tidak ditemukan' }, { 'Cache-Control': 'no-store' }, req);
  }
  const totalSize = stat.size;
  const headers = corsHeaders(req, {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, max-age=86400',
    ...(req?.requestId ? { 'X-Request-Id': req.requestId } : {}),
  });
  if (downloadFilename) {
    const safeName = String(downloadFilename).replace(/["\r\n]/g, '_');
    headers['Content-Disposition'] = `attachment; filename="${safeName}"`;
  }

  const range = req.headers.range;
  if (range && !downloadFilename) {
    const m = range.match(/bytes=(\d*)-(\d*)/);
    if (m) {
      const start = m[1] ? Number(m[1]) : 0;
      const end = m[2] ? Math.min(Number(m[2]), totalSize - 1) : totalSize - 1;
      if (start >= totalSize || end < start) {
        res.writeHead(416, corsHeaders(req, { 'Content-Range': `bytes */${totalSize}` }));
        res.end();
        return;
      }
      res.writeHead(206, {
        ...headers,
        'Content-Range': `bytes ${start}-${end}/${totalSize}`,
        'Content-Length': end - start + 1,
      });
      pipeFileSafe(filePath, res, { start, end }, logger);
      return;
    }
  }

  res.writeHead(200, { ...headers, 'Content-Length': totalSize });
  pipeFileSafe(filePath, res, undefined, logger);
}

function streamChunkToFile(req, filePath, maxChunkBytes) {
  return new Promise((resolve, reject) => {
    let written = 0;
    let settled = false;
    const ws = fs.createWriteStream(filePath, { flags: 'a' });

    const fail = (err) => {
      if (settled) return;
      settled = true;
      try {
        ws.destroy();
      } catch {}
      reject(err);
    };

    ws.on('error', fail);
    req.on('error', fail);
    req.on('aborted', () => fail(new Error('Upload dibatalkan oleh klien')));

    req.on('data', (chunk) => {
      written += chunk.length;
      if (written > maxChunkBytes) {
        req.pause();
        fail(new Error(`Ukuran chunk melebihi batas (${Math.round(maxChunkBytes / 1048576)} MB)`));
        return;
      }
      if (!ws.write(chunk)) {
        req.pause();
        ws.once('drain', () => req.resume());
      }
    });

    req.on('end', () => {
      if (settled) return;
      ws.end(() => {
        if (!settled) {
          settled = true;
          resolve(written);
        }
      });
    });
  });
}

module.exports = {
  getLocalIPv4s,
  corsHeaders,
  sendJson,
  isValidImageBuffer,
  isValidCachedImageFile,
  readJsonBody,
  pipeFileSafe,
  streamFileWithRange,
  streamChunkToFile,
};
