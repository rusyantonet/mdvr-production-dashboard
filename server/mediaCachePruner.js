'use strict';

const fs = require('fs');
const fsp = fs.promises;
const path = require('path');

async function collectFilesRecursive(dirPath, rootPath, files, emptyDirs) {
  let entries;
  try {
    entries = await fsp.readdir(dirPath, { withFileTypes: true });
  } catch {
    return 0;
  }

  let childCount = 0;
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      const subCount = await collectFilesRecursive(fullPath, rootPath, files, emptyDirs);
      if (subCount === 0) {
        emptyDirs.push(fullPath);
      } else {
        childCount += subCount;
      }
    } else if (entry.isFile()) {
      try {
        const st = await fsp.stat(fullPath);
        files.push({
          filePath: fullPath,
          size: st.size,
          mtimeMs: st.mtimeMs,
        });
        childCount += 1;
      } catch {
        // File sudah dihapus oleh proses lain
      }
    }
  }
  return childCount;
}

async function pruneMediaCacheLru({
  cacheDir,
  maxCacheMb = 1024,
  maxCacheFiles = 10000,
} = {}) {
  const maxBytes = Math.max(1, Number(maxCacheMb) || 1024) * 1024 * 1024;
  const maxFiles = Math.max(10, Number(maxCacheFiles) || 10000);
  const result = {
    deletedFiles: 0,
    freedBytes: 0,
    removedDirs: 0,
    remainingFiles: 0,
    remainingBytes: 0,
  };

  if (!cacheDir) return result;
  try {
    await fsp.access(cacheDir);
  } catch {
    return result;
  }

  const files = [];
  const emptyDirs = [];
  await collectFilesRecursive(cacheDir, cacheDir, files, emptyDirs);

  let totalBytes = files.reduce((acc, f) => acc + f.size, 0);
  let remainingFiles = files.length;

  // Hapus direktori kosong yang sudah ada
  for (const dir of emptyDirs) {
    if (dir === cacheDir) continue;
    try {
      await fsp.rmdir(dir);
      result.removedDirs += 1;
    } catch {}
  }

  if (totalBytes > maxBytes || remainingFiles > maxFiles) {
    const targetBytes = Math.floor(maxBytes * 0.9);
    const targetFiles = Math.floor(maxFiles * 0.9);
    // Evict file paling lama diakses/dimodifikasi lebih dulu (LRU by mtime)
    files.sort((a, b) => a.mtimeMs - b.mtimeMs);

    const touchedDirs = new Set();
    for (const f of files) {
      if (totalBytes <= targetBytes && remainingFiles <= targetFiles) break;
      try {
        await fsp.unlink(f.filePath);
        totalBytes = Math.max(0, totalBytes - f.size);
        remainingFiles = Math.max(0, remainingFiles - 1);
        result.deletedFiles += 1;
        result.freedBytes += f.size;
        const parentDir = path.dirname(f.filePath);
        if (parentDir !== cacheDir) touchedDirs.add(parentDir);
      } catch {}
    }

    for (const dir of touchedDirs) {
      try {
        const rest = await fsp.readdir(dir);
        if (rest.length === 0) {
          await fsp.rmdir(dir);
          result.removedDirs += 1;
        }
      } catch {}
    }
  }

  result.remainingFiles = remainingFiles;
  result.remainingBytes = totalBytes;
  return result;
}

function startMediaCachePruner({
  cacheDir,
  maxCacheMb = 1024,
  maxCacheFiles = 10000,
  intervalMs = 30 * 60 * 1000,
  logger = null,
} = {}) {
  let running = false;
  let lastRunAt = null;
  let lastResult = null;

  const runNow = async () => {
    if (running) return lastResult;
    running = true;
    try {
      const res = await pruneMediaCacheLru({ cacheDir, maxCacheMb, maxCacheFiles });
      lastRunAt = new Date().toISOString();
      lastResult = res;
      if ((res.deletedFiles > 0 || res.removedDirs > 0) && logger) {
        logger.info('Media cache LRU prune completed', {
          deletedFiles: res.deletedFiles,
          freedMb: Number((res.freedBytes / 1048576).toFixed(2)),
          removedDirs: res.removedDirs,
          remainingFiles: res.remainingFiles,
          remainingMb: Number((res.remainingBytes / 1048576).toFixed(2)),
        });
      }
      return res;
    } catch (err) {
      if (logger) {
        logger.warn('Media cache LRU prune failed', { err });
      }
      return lastResult;
    } finally {
      running = false;
    }
  };

  // Jalankan secara asynchronous tanpa memblokir startup
  setImmediate(() => {
    runNow().catch(() => {});
  });
  const timer = setInterval(() => {
    runNow().catch(() => {});
  }, Math.max(60 * 1000, Number(intervalMs) || 30 * 60 * 1000));
  if (timer.unref) timer.unref();

  return {
    runNow,
    stop: () => clearInterval(timer),
    getStats: () => ({
      maxCacheMb,
      maxCacheFiles,
      lastRunAt,
      lastResult,
    }),
  };
}

module.exports = {
  pruneMediaCacheLru,
  startMediaCachePruner,
};
