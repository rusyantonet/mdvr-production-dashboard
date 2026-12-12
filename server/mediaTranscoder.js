'use strict';

const fs = require('fs');
const { spawn } = require('child_process');

function defaultRunProcess(bin, args, timeoutMs = 60000) {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer =
      timeoutMs > 0
        ? setTimeout(() => {
            if (settled) return;
            settled = true;
            try {
              proc.kill('SIGKILL');
            } catch (_) {}
            reject(new Error(`${bin} timeout after ${timeoutMs}ms`));
          }, timeoutMs)
        : null;

    proc.stdout.on('data', (d) => (stdout += d.toString()));
    proc.stderr.on('data', (d) => (stderr += d.toString().slice(-2000)));
    proc.on('error', (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(err);
    });
    proc.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (code === 0) resolve(stdout.trim());
      else reject(new Error(`${bin} exit ${code}: ${stderr.slice(-200)}`));
    });
  });
}

/**
 * Bounded-concurrency + single-flight FFmpeg transcoder.
 * - Membatasi proses FFmpeg paralel (default max 2) agar CPU tidak 100% dan event loop / SSE tetap responsif.
 * - Single-flight dedup: jika beberapa operator memutar video yang sama serentak, FFmpeg hanya jalan 1x.
 */
class MediaTranscoder {
  constructor({
    maxConcurrent = 2,
    timeoutMs = 60000,
    runProcess = defaultRunProcess,
    logger = null,
  } = {}) {
    this.maxConcurrent = Math.max(1, Number(maxConcurrent || 2));
    this.timeoutMs = Math.max(5000, Number(timeoutMs || 60000));
    this.runProcess = runProcess;
    this.logger = logger;

    this.activeJobs = 0;
    this.queue = [];
    this.inFlightByOutput = new Map();
    this.completedJobs = 0;
    this.failedJobs = 0;
  }

  _enqueue(taskFn) {
    return new Promise((resolve, reject) => {
      const run = async () => {
        this.activeJobs += 1;
        try {
          const result = await taskFn();
          this.completedJobs += 1;
          resolve(result);
        } catch (err) {
          this.failedJobs += 1;
          reject(err);
        } finally {
          this.activeJobs = Math.max(0, this.activeJobs - 1);
          const next = this.queue.shift();
          if (next) next();
        }
      };

      if (this.activeJobs < this.maxConcurrent) {
        run();
      } else {
        this.queue.push(run);
      }
    });
  }

  async _transcodeInternal(inputPath, outputPath) {
    if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) return true;

    // Cek jika sudah H.264 MP4
    if (inputPath.toLowerCase().endsWith('.mp4')) {
      try {
        const codec = (
          await this.runProcess(
            'ffprobe',
            [
              '-v',
              'error',
              '-select_streams',
              'v:0',
              '-show_entries',
              'stream=codec_name',
              '-of',
              'default=noprint_wrappers=1:nokey=1',
              inputPath,
            ],
            Math.min(this.timeoutMs, 15000)
          )
        ).toLowerCase();
        if (codec === 'h264') return false;
      } catch (_) {}
    }

    for (const extraArgs of [[], ['-f', 'h264']]) {
      try {
        await this.runProcess(
          'ffmpeg',
          [
            '-y',
            '-hide_banner',
            '-loglevel',
            'error',
            ...extraArgs,
            '-i',
            inputPath,
            '-c:v',
            'libx264',
            '-preset',
            'veryfast',
            '-crf',
            '24',
            '-pix_fmt',
            'yuv420p',
            '-movflags',
            '+faststart',
            '-c:a',
            'aac',
            '-b:a',
            '96k',
            outputPath,
          ],
          this.timeoutMs
        );
        if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) return true;
      } catch (err) {
        if (this.logger) {
          this.logger.warn('FFmpeg transcode attempt failed', {
            inputPath,
            extraArgs,
            err,
          });
        }
        try {
          if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath);
        } catch (_) {}
      }
    }
    return false;
  }

  async transcodeForBrowser(inputPath, outputPath) {
    if (fs.existsSync(outputPath) && fs.statSync(outputPath).size > 0) return true;

    const existing = this.inFlightByOutput.get(outputPath);
    if (existing) return existing;

    const promise = this._enqueue(() => this._transcodeInternal(inputPath, outputPath)).finally(
      () => {
        this.inFlightByOutput.delete(outputPath);
      }
    );
    this.inFlightByOutput.set(outputPath, promise);
    return promise;
  }

  getStats() {
    return {
      maxConcurrent: this.maxConcurrent,
      activeJobs: this.activeJobs,
      queuedJobs: this.queue.length,
      inFlightDedupKeys: this.inFlightByOutput.size,
      completedJobs: this.completedJobs,
      failedJobs: this.failedJobs,
    };
  }
}

module.exports = {
  MediaTranscoder,
  defaultRunProcess,
};
