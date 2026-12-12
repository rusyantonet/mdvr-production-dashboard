'use strict';

// ============================================================================
// [DEV ONLY] AUTO-CLEANUP CACHE MEDIA (SEMENTARA UNTUK TAHAP DEVELOPMENT)
// PENGINGAT DEPLOYMENT: Hapus file ini beserta pemanggilannya di server/index.js
// (atau set MEDIA_CACHE_CLEANUP_ENABLED=false) sebelum deploy ke production!
// ============================================================================

const fs = require('fs');
const path = require('path');

function pruneMediaCache(cacheDir, maxAgeDays = 1) {
  if (!cacheDir || !fs.existsSync(cacheDir)) {
    return { deletedFiles: 0, freedBytes: 0, removedDirs: 0 };
  }
  const cutoffMs = Date.now() - Math.max(1, Number(maxAgeDays || 1)) * 24 * 60 * 60 * 1000;
  let deletedFiles = 0;
  let freedBytes = 0;
  let removedDirs = 0;

  let entries = [];
  try {
    entries = fs.readdirSync(cacheDir, { withFileTypes: true });
  } catch {
    return { deletedFiles, freedBytes, removedDirs };
  }

  for (const entry of entries) {
    const fullPath = path.join(cacheDir, entry.name);
    if (entry.isDirectory()) {
      let subEntries = [];
      try {
        subEntries = fs.readdirSync(fullPath, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const sub of subEntries) {
        if (!sub.isFile()) continue;
        const filePath = path.join(fullPath, sub.name);
        try {
          const st = fs.statSync(filePath);
          if (st.mtimeMs < cutoffMs) {
            fs.unlinkSync(filePath);
            deletedFiles++;
            freedBytes += st.size;
          }
        } catch (_) {}
      }
      try {
        if (fs.readdirSync(fullPath).length === 0) {
          fs.rmdirSync(fullPath);
          removedDirs++;
        }
      } catch (_) {}
    } else if (entry.isFile()) {
      try {
        const st = fs.statSync(fullPath);
        if (st.mtimeMs < cutoffMs) {
          fs.unlinkSync(fullPath);
          deletedFiles++;
          freedBytes += st.size;
        }
      } catch (_) {}
    }
  }

  return { deletedFiles, freedBytes, removedDirs };
}

function startDevMediaCacheCleanup({
  cacheDir,
  enabled = true,
  maxAgeDays = 1,
  intervalMs = 60 * 60 * 1000,
}) {
  if (!enabled) return { stop: () => {} };

  const run = () => {
    const res = pruneMediaCache(cacheDir, maxAgeDays);
    if (res.deletedFiles > 0 || res.removedDirs > 0) {
      const mb = (res.freedBytes / (1024 * 1024)).toFixed(2);
      console.log(
        `[DEV MEDIA CLEANUP] Menghapus ${res.deletedFiles} file cache > ${maxAgeDays} hari (${mb} MB), ${res.removedDirs} folder kosong.`
      );
    }
  };

  run();
  const timer = setInterval(run, Math.max(60 * 1000, Number(intervalMs || 3600000)));
  if (timer.unref) timer.unref();
  return {
    stop: () => clearInterval(timer),
  };
}

module.exports = { pruneMediaCache, startDevMediaCacheCleanup };
