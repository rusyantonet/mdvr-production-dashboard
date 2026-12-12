'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MediaTranscoder } = require('../server/mediaTranscoder');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

test('mediaTranscoder: enforces maxConcurrent ceiling across queued jobs', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-transcode-'));
  let running = 0;
  let peak = 0;
  let calls = 0;

  const transcoder = new MediaTranscoder({
    maxConcurrent: 2,
    runProcess: async (bin, args) => {
      if (bin === 'ffprobe') return 'hevc';
      running += 1;
      calls += 1;
      peak = Math.max(peak, running);
      await sleep(30);
      const outPath = args[args.length - 1];
      fs.writeFileSync(outPath, Buffer.from('mp4data'));
      running -= 1;
      return '';
    },
  });

  try {
    const jobs = [];
    for (let i = 0; i < 5; i += 1) {
      const inp = path.join(tmpDir, `in_${i}.avmsg`);
      const out = path.join(tmpDir, `out_${i}.web.mp4`);
      fs.writeFileSync(inp, Buffer.from('raw'));
      jobs.push(transcoder.transcodeForBrowser(inp, out));
    }
    const results = await Promise.all(jobs);
    assert.deepEqual(results, [true, true, true, true, true]);
    assert.equal(calls, 5);
    assert.ok(peak <= 2, `peak concurrency (${peak}) must be <= 2`);
    assert.equal(transcoder.getStats().activeJobs, 0);
    assert.equal(transcoder.getStats().completedJobs, 5);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('mediaTranscoder: single-flight deduplicates concurrent requests for same output', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-sf-'));
  let ffmpegCalls = 0;

  const transcoder = new MediaTranscoder({
    maxConcurrent: 2,
    runProcess: async (_bin, args) => {
      ffmpegCalls += 1;
      await sleep(40);
      fs.writeFileSync(args[args.length - 1], Buffer.from('mp4bytes'));
      return '';
    },
  });

  try {
    const inp = path.join(tmpDir, 'same.avmsg');
    const out = path.join(tmpDir, 'same.web.mp4');
    fs.writeFileSync(inp, Buffer.from('raw'));

    const [r1, r2, r3] = await Promise.all([
      transcoder.transcodeForBrowser(inp, out),
      transcoder.transcodeForBrowser(inp, out),
      transcoder.transcodeForBrowser(inp, out),
    ]);
    assert.deepEqual([r1, r2, r3], [true, true, true]);
    assert.equal(ffmpegCalls, 1, 'concurrent callers must trigger FFmpeg only once');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
