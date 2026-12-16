'use strict';

const fs = require('fs');
const path = require('path');
const { pipeFileSafe, securityHeaders } = require('./httpUtils');

function isPathInsideRoot(targetPath, rootDir) {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget === resolvedRoot || resolvedTarget.startsWith(resolvedRoot + path.sep);
}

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

  function tryServeCustomSound(reqPath, res, req = null) {
    if (reqPath === '/sounds/manifest.json') {
      const files = listCustomSoundFiles();
      res.writeHead(200, {
        ...securityHeaders(req, { isHtml: false }),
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
      res.writeHead(400, {
        ...securityHeaders(req, { isHtml: false }),
        'Content-Type': 'text/plain; charset=utf-8',
      });
      res.end('Bad Request');
      return true;
    }

    if (
      !requestedName ||
      requestedName.includes('/') ||
      requestedName.includes('\\') ||
      requestedName.includes('..') ||
      requestedName.includes('\0')
    ) {
      res.writeHead(404, {
        ...securityHeaders(req, { isHtml: false }),
        'Content-Type': 'text/plain; charset=utf-8',
      });
      res.end('Sound not found');
      return true;
    }

    const ext = path.extname(requestedName).toLowerCase();
    if (!AUDIO_EXTENSIONS.has(ext)) {
      res.writeHead(404, {
        ...securityHeaders(req, { isHtml: false }),
        'Content-Type': 'text/plain; charset=utf-8',
      });
      res.end('Sound not found');
      return true;
    }

    const dirs = [customSoundsDir, path.join(webDistDir, 'sounds')];
    for (const dir of dirs) {
      const candidate = path.resolve(dir, requestedName);
      // SEC-10: Gunakan boundary separator penuh (path.resolve + path.sep) untuk mencegah prefix bypass
      if (!isPathInsideRoot(candidate, dir)) continue;
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        res.writeHead(200, {
          ...securityHeaders(req, { isHtml: false }),
          'Content-Type': MIME_TYPES[ext] || 'audio/mpeg',
          'Cache-Control': 'no-cache',
        });
        pipeFileSafe(candidate, res, undefined, logger);
        return true;
      }
    }

    res.writeHead(404, {
      ...securityHeaders(req, { isHtml: false }),
      'Content-Type': 'text/plain; charset=utf-8',
    });
    res.end('Sound not found');
    return true;
  }

  function tryServeSpa(reqPath, res, { headOnly = false, req = null } = {}) {
    if (!headOnly && tryServeCustomSound(reqPath, res, req)) return true;
    if (!fs.existsSync(webDistDir)) return false;

    let decodedPath = reqPath;
    try {
      decodedPath = decodeURIComponent(reqPath);
    } catch {
      res.writeHead(400, {
        ...securityHeaders(req, { isHtml: false }),
        'Content-Type': 'text/plain; charset=utf-8',
      });
      res.end('Bad Request');
      return true;
    }
    if (decodedPath.includes('\0')) {
      res.writeHead(400, {
        ...securityHeaders(req, { isHtml: false }),
        'Content-Type': 'text/plain; charset=utf-8',
      });
      res.end('Bad Request');
      return true;
    }

    const resolvedWebDist = path.resolve(webDistDir);
    const trimmedRel = decodedPath.replace(/^[/\\]+/, '');
    const safeRel = path.normalize(trimmedRel).replace(/^(\.\.[/\\])+/, '');
    let filePath = path.resolve(
      resolvedWebDist,
      !safeRel || safeRel === '.' || safeRel === '/' || safeRel === '\\' ? 'index.html' : safeRel
    );
    // SEC-10: Pastikan filePath berada ketat di dalam webDistDir menggunakan boundary separator
    if (!isPathInsideRoot(filePath, resolvedWebDist)) return false;
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      if (reqPath.startsWith('/api/')) return false;
      filePath = path.resolve(resolvedWebDist, 'index.html');
      if (!fs.existsSync(filePath)) return false;
    }
    const ext = path.extname(filePath).toLowerCase();
    const baseName = path.basename(filePath).toLowerCase();
    const isAsset = filePath.includes(`${path.sep}assets${path.sep}`);
    const isSwOrManifest = baseName === 'sw.js' || ext === '.webmanifest';
    // Service Worker (/sw.js) & Web Worker (.js) menegakkan header CSP miliknya sendiri;
    // jangan pernah beri `default-src 'none'` agar `fetch()` same-origin di dalam sw.js tidak diblokir CSP!
    const isWorkerScript = baseName === 'sw.js' || ext === '.js';
    res.writeHead(200, {
      ...securityHeaders(req, { isHtml: ext === '.html', isWorker: isWorkerScript }),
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
