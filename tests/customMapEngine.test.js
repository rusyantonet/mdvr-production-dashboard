'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { CustomMapEngine, TILE_CACHE_VERSION } = require('../server/customMapEngine');

test('customMapEngine: pruneTileCache evicts oldest tiles when exceeding maxCacheFiles', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-tiles-'));
  try {
    const engine = new CustomMapEngine({
      tileCacheDir: tmpDir,
      maxCacheMb: 64,
      maxCacheFiles: 100, // floor is 100
    });

    const tileDir = path.join(tmpDir, TILE_CACHE_VERSION, 'user1', 'map1', '12', '100');
    fs.mkdirSync(tileDir, { recursive: true });

    const baseTimeSec = Math.floor(Date.now() / 1000) - 500;
    for (let i = 0; i < 120; i += 1) {
      const f = path.join(tileDir, `${i}.png`);
      fs.writeFileSync(f, Buffer.alloc(64, 1));
      const t = baseTimeSec + i;
      fs.utimesSync(f, t, t);
    }

    const stats = engine.pruneTileCache();
    assert.equal(stats.scannedFiles, 120);
    assert.equal(stats.deletedFiles, 30, 'prunes down to 90% of maxCacheFiles (90)');
    assert.equal(stats.remainingFiles, 90);

    // Oldest files (0..29) should be deleted; newest (30..119) should remain
    assert.equal(fs.existsSync(path.join(tileDir, '0.png')), false);
    assert.equal(fs.existsSync(path.join(tileDir, '29.png')), false);
    assert.equal(fs.existsSync(path.join(tileDir, '30.png')), true);
    assert.equal(fs.existsSync(path.join(tileDir, '119.png')), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
