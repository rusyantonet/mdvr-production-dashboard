'use strict';

const fs = require('fs');
const path = require('path');
const { pipeFileSafe } = require('./httpUtils');

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.ogg', '.m4a']);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.woff2': 'font/woff2',
};

function createStaticServer({ webDistDir, customSoundsDir, logger = null }) {
  function listCustomSoundFiles() {
    const dirs = [customSoundsDir, path.join(webDistDir, 'sounds')];
    const byLowerName = new Map();
    for (const dir of dirs) {
      if (!fs.existsSync(dir)) continue;
      let entries = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch (_) {
        continue;
      }
      for (const ent of entries) {
        if (!ent.isFile()) continue;
        const ext = path.extname(ent.name).toLowerCase();
        if (!AUDIO_EXTENSIONS.has(ext)) continue;
        const key = ent.name.toLowerCase();
        if (byLowerName.has(key)) continue;
        try {
          const st = fs.statSync(path.join(dir, ent.name));
          if (st.size <= 0) continue;
          byLowerName.set(key, {
            name: ent.name,
            baseName: path.basename(ent.name, ext).toLowerCase(),
            ext,
            mtimeMs: Math.round(st.mtimeMs),
            url: `/sounds/${encodeURIComponent(ent.name)}?v=${Math.round(st.mtimeMs)}`,
          });
        } catch (_) {}
      }
    }
    return Array.from(byLowerName.values()).sort((a, b) => a.name.localeCompare(b.name));
  }

  function tryServeCustomSound(reqPath, res) {
    if (reqPath === '/sounds/manifest.json') {
      const files = listCustomSoundFiles();
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-cache, no-store, must-revalidate',
      });
      res.end(JSON.stringify({ files }));
      return true;
    }

    if (!reqPath.startsWith('/sounds/')) return false;

    let requestedName = '';
    try {
      requestedName = decodeURIComponent(reqPath.slice('/sounds/'.length));
    } catch (_) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return true;
    }

    if (
      !requestedName ||
      requestedName.includes('/') ||
      requestedName.includes('\\') ||
      requestedName.includes('..')
    ) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Sound not found');
      return true;
    }

    const ext = path.extname(requestedName).toLowerCase();
    if (!AUDIO_EXTENSIONS.has(ext)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Sound not found');
      return true;
    }

    const dirs = [customSoundsDir, path.join(webDistDir, 'sounds')];
    for (const dir of dirs) {
      const candidate = path.join(dir, requestedName);
      if (!candidate.startsWith(dir)) continue;
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'audio/mpeg',
          'Cache-Control': 'no-cache',
        });
        pipeFileSafe(candidate, res, undefined, logger);
        return true;
      }
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Sound not found');
    return true;
  }

  function tryServeSpa(reqPath, res, { headOnly = false } = {}) {
    if (!headOnly && tryServeCustomSound(reqPath, res)) return true;
    if (!fs.existsSync(webDistDir)) return false;
    const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
    let filePath = path.join(webDistDir, safeRel === '/' || safeRel === '\\' ? 'index.html' : safeRel);
    if (!filePath.startsWith(webDistDir)) return false;
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      if (reqPath.startsWith('/api/')) return false;
      filePath = path.join(webDistDir, 'index.html');
      if (!fs.existsSync(filePath)) return false;
    }
    const ext = path.extname(filePath).toLowerCase();
    const baseName = path.basename(filePath).toLowerCase();
    const isAsset = filePath.includes(`${path.sep}assets${path.sep}`);
    const isSwOrManifest = baseName === 'sw.js' || ext === '.webmanifest';
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': isSwOrManifest
        ? 'no-cache, no-store, must-revalidate'
        : isAsset
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
    });
    if (headOnly) {
      res.end();
      return true;
    }
    pipeFileSafe(filePath, res, undefined, logger);
    return true;
  }

  return {
    listCustomSoundFiles,
    tryServeCustomSound,
    tryServeSpa,
  };
}

module.exports = {
  createStaticServer,
  AUDIO_EXTENSIONS,
  MIME_TYPES,
};
