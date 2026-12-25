'use strict';

const fs = require('fs');
const tls = require('tls');
const { spawn } = require('child_process');
const WebSocket = require('ws');

const PACKET_TYPE_CONFIG = 0x01;
const PACKET_TYPE_VIDEO = 0x02;
const PACKET_TYPE_AUDIO_CONFIG = 0x03;
const PACKET_TYPE_AUDIO = 0x04;
const BINARY_HEADER_BYTES = 10;

function deriveDefaultDvrWsUrl(ms06BaseUrl) {
  try {
    const u = new URL(ms06BaseUrl || 'https://msd.snctechnologies.com:37495');
    return `wss://${u.hostname}:34011`;
  } catch {
    return 'wss://msd.snctechnologies.com:34011';
  }
}

function buildUpstreamStreamUrl({ dvrWsUrl, imei, channel = 1 }) {
  const base = String(dvrWsUrl || '').replace(/\/+$/, '');
  const cleanImei = String(imei || '').replace(/[^0-9a-zA-Z_-]/g, '');
  const ch = Math.max(1, Math.min(16, Math.round(Number(channel) || 1)));
  // URL kanonik DVR MS06 (:34011); perpindahan SD/HD & Audio dikontrol in-band via SWITCH_BITRATE & SWITCH_AUDIO
  return `${base}/2/${cleanImei}/${ch}/0/1/0/1/0/2/0`;
}

function parseBinaryPacketHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length <= BINARY_HEADER_BYTES) {
    return null;
  }
  const packetType = buf[0];
  const isKeyFrame = buf[1] === 1;
  const timestampUs = Number(buf.readBigUInt64BE(2));
  const payload = buf.subarray(BINARY_HEADER_BYTES);
  return { packetType, isKeyFrame, timestampUs, payload };
}

function detectCodecKind(mimeCodecStr) {
  const s = String(mimeCodecStr || '').toLowerCase();
  if (s.startsWith('hvc1') || s.startsWith('hev1') || s.includes('265') || s.includes('hevc')) {
    return 'hevc';
  }
  if (s.startsWith('avc1') || s.startsWith('avc3') || s.includes('264')) {
    return 'h264';
  }
  return 'hevc';
}

class LiveStreamManager {
  constructor({
    dvrWsUrl,
    strictSsl = false,
    caCertPath = '',
    caCert = null,
    maxConcurrentStreams = 32,
    maxStreamsPerAccount = 16,
    maxViewersPerStream = 10,
    maxCompatTranscoders = 2,
    graceCloseMs = 2000,
    stallTimeoutMs = 20000,
    handshakeTimeoutMs = 12000,
    maxGopFrames = 60,
    maxGopBytes = 2 * 1024 * 1024,
    ffmpegBin = 'ffmpeg',
    createUpstreamWs = null,
    spawnProcess = null,
    logger = null,
  } = {}) {
    this.dvrWsUrl = String(dvrWsUrl || 'wss://msd.snctechnologies.com:34011').replace(/\/+$/, '');
    this.strictSsl = Boolean(strictSsl);
    this.caCertPath = String(caCertPath || '').trim();
    this.caCert = caCert || null;
    if (!this.caCert && this.caCertPath) {
      try {
        this.caCert = fs.readFileSync(this.caCertPath);
      } catch (err) {
        if (logger) {
          logger.error('Failed to read MS06_CA_CERT_PATH for LiveStreamManager', {
            caCertPath: this.caCertPath,
            err,
          });
        }
        throw new Error(`MS06_CA_CERT_READ_FAILED: ${this.caCertPath}`);
      }
    }
    this.maxConcurrentStreams = Math.max(1, Number(maxConcurrentStreams) || 32);
    this.maxStreamsPerAccount = Math.max(1, Number(maxStreamsPerAccount) || 16);
    this.maxViewersPerStream = Math.max(1, Number(maxViewersPerStream) || 10);
    this.maxCompatTranscoders = Math.max(1, Number(maxCompatTranscoders) || 2);
    const parsedGrace = Number(graceCloseMs);
    this.graceCloseMs = Number.isFinite(parsedGrace) && parsedGrace >= 0 ? parsedGrace : 2000;
    this.stallTimeoutMs = Math.max(5000, Number(stallTimeoutMs) || 20000);
    this.handshakeTimeoutMs = Math.max(3000, Number(handshakeTimeoutMs) || 12000);
    this.maxGopFrames = Math.max(10, Number(maxGopFrames) || 60);
    this.maxGopBytes = Math.max(256 * 1024, Number(maxGopBytes) || 2 * 1024 * 1024);
    this.ffmpegBin = ffmpegBin;
    this.createUpstreamWs =
      createUpstreamWs ||
      ((url) => new WebSocket(url, this._buildUpstreamWsOptions()));
    this.spawnProcess = spawnProcess || spawn;
    this.logger = logger;

    // key ("imei:ch:streamType") -> StreamSession
    this.streams = new Map();
    this.activeCompatCount = 0;
  }

  _buildUpstreamWsOptions() {
    const opts = {
      rejectUnauthorized: this.strictSsl,
      handshakeTimeout: this.handshakeTimeoutMs,
      family: 4,
    };
    if (this.caCert) {
      // Gabungkan CA bawaan Node.js dengan CA/intermediate bundle custom agar cert publik + intermediate chain tetap lolos
      opts.ca = [...tls.rootCertificates, this.caCert];
    }
    return opts;
  }

  _makeKey(imei, channel, streamType) {
    const ch = Math.max(1, Math.min(16, Math.round(Number(channel) || 1)));
    const st = Number(streamType) === 0 ? 0 : 1;
    return `${String(imei).trim()}:${ch}:${st}`;
  }

  _countStreamsForAccount(accountKey) {
    const normalized = String(accountKey || '').trim().toLowerCase();
    if (!normalized) return 0;
    let count = 0;
    for (const s of this.streams.values()) {
      if (s.accountKey === normalized) count += 1;
    }
    return count;
  }

  countStreamsForAccount(userId) {
    return this._countStreamsForAccount(userId);
  }

  _getOrCreateStream({ imei, channel, streamType, userId = '' }) {
    const ch = Math.max(1, Math.min(16, Math.round(Number(channel) || 1)));
    const st = Number(streamType) === 0 ? 0 : 1;
    const key = this._makeKey(imei, ch, st);

    // Tutup segera sibling stream (SD <-> HD pada unit+channel yang sama) yang sudah 0 viewer dalam grace window
    // agar MDVR/MS06 tidak mengalami bentrok bitrate saat operator beralih SD <-> HD.
    const siblingKey = this._makeKey(imei, ch, st === 0 ? 1 : 0);
    const sibling = this.streams.get(siblingKey);
    if (sibling && this._viewerCount(sibling) === 0) {
      if (sibling.graceTimer) {
        clearTimeout(sibling.graceTimer);
        sibling.graceTimer = null;
      }
      this._closeStream(sibling, 'QUALITY_SWITCHED', 'Beralih kualitas SD/HD');
    }

    let session = this.streams.get(key);
    if (session) {
      if (session.graceTimer) {
        clearTimeout(session.graceTimer);
        session.graceTimer = null;
      }
      return session;
    }

    const accountKey = String(userId || '').trim().toLowerCase();
    if (accountKey && this._countStreamsForAccount(accountKey) >= this.maxStreamsPerAccount) {
      const err = new Error(
        `Batas maksimal ${this.maxStreamsPerAccount} live stream aktif per akun tercapai. Tutup salah satu kamera terlebih dahulu.`
      );
      err.statusCode = 429;
      err.code = 'ACCOUNT_LIMIT_REACHED';
      throw err;
    }

    if (this.streams.size >= this.maxConcurrentStreams) {
      const err = new Error(
        `Batas maksimal ${this.maxConcurrentStreams} live stream aktif tercapai. Tutup salah satu kamera terlebih dahulu.`
      );
      err.statusCode = 429;
      err.code = 'GLOBAL_LIMIT_REACHED';
      throw err;
    }

    const upstreamUrl = buildUpstreamStreamUrl({
      dvrWsUrl: this.dvrWsUrl,
      imei,
      channel: ch,
    });

    session = {
      key,
      imei: String(imei).trim(),
      accountKey,
      channel: ch,
      streamType: st,
      upstreamUrl,
      upstreamWs: null,
      upstreamOpen: false,
      state: 'connecting', // connecting | live | closed
      createdAt: Date.now(),
      lastDataAt: Date.now(),
      bytesIn: 0,
      framesIn: 0,
      codecString: null,
      codecKind: 'hevc',
      activeBitrate: st,
      audioUpstreamEnabled: false,
      lastMimeJson: null,
      lastConfigPacket: null,
      lastAudioMimeJson: null,
      lastAudioConfigPacket: null,
      gopPackets: [],
      gopBytes: 0,
      rawViewers: new Set(),
      audioViewers: new Set(),
      compatViewers: new Set(),
      compatFfmpeg: null,
      compatMjpegBuffer: Buffer.alloc(0),
      compatLastJpeg: null,
      graceTimer: null,
      stallTimer: null,
    };

    this.streams.set(key, session);
    this._startUpstream(session);
    return session;
  }

  _sendUpstreamJson(session, obj) {
    const ws = session.upstreamWs;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  _syncUpstreamAudio(session) {
    const wantAudio = session.audioViewers.size > 0;
    if (!session.upstreamOpen) return;
    if (wantAudio === session.audioUpstreamEnabled) return;
    if (this._sendUpstreamJson(session, { type: 'SWITCH_AUDIO', data: { audio: wantAudio ? 1 : 0 } })) {
      session.audioUpstreamEnabled = wantAudio;
      if (this.logger) {
        this.logger.debug('Live stream upstream audio toggled', {
          streamKey: session.key,
          audio: wantAudio ? 1 : 0,
          audioViewers: session.audioViewers.size,
        });
      }
    }
  }

  _startUpstream(session) {
    if (this.logger) {
      this.logger.info('Live stream starting upstream', {
        streamKey: session.key,
        imei: session.imei,
        channel: session.channel,
        streamType: session.streamType === 0 ? 'main' : 'sub',
        activeStreams: this.streams.size,
      });
    }

    let ws;
    try {
      ws = this.createUpstreamWs(session.upstreamUrl);
    } catch (err) {
      this._closeStream(session, 'UPSTREAM_INIT_ERROR', err.message || 'Gagal membuka stream kamera');
      return;
    }
    session.upstreamWs = ws;

    session.stallTimer = setInterval(() => {
      if (session.state === 'closed') return;
      const idleMs = Date.now() - session.lastDataAt;
      if (idleMs > this.stallTimeoutMs) {
        this._closeStream(
          session,
          'STREAM_STALL_TIMEOUT',
          'Kamera tidak mengirim data video. Pastikan unit online dan sinyal stabil.'
        );
      }
    }, 3000);
    if (session.stallTimer.unref) session.stallTimer.unref();

    ws.on('open', () => {
      if (session.state === 'closed') return;
      session.upstreamOpen = true;
      session.lastDataAt = Date.now();
      // Koneksi baru MS06 :34011 selalu mulai pada sub-stream (SD); kirim SWITCH_BITRATE=0 hanya untuk HD (Main-Stream)
      if (session.streamType === 0) {
        this._sendUpstreamJson(session, { type: 'SWITCH_BITRATE', data: { bitrate: 0 } });
      }
      // Aktifkan audio upstream bila sudah ada viewer yang meminta suara
      this._syncUpstreamAudio(session);
      this._broadcastControl(session, {
        type: 'STREAM_STATUS',
        status: 'connected',
        viewers: this._viewerCount(session),
        channel: session.channel,
        streamType: session.streamType,
      });
    });

    ws.on('message', (data, isBinary) => {
      if (session.state === 'closed') return;
      session.lastDataAt = Date.now();

      if (!isBinary) {
        const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data);
        let parsed = null;
        try {
          parsed = JSON.parse(text);
        } catch {}

        if (parsed?.type === 'AUDIO_MIME') {
          session.lastAudioMimeJson = text;
          for (const viewer of session.audioViewers) {
            this._safeSendWs(viewer, text, false);
          }
          return;
        }

        if (parsed?.type === 'VIDEO_MIME') {
          session.lastMimeJson = text;
          if (parsed?.data?.data) {
            session.codecString = String(parsed.data.data);
            session.codecKind = detectCodecKind(session.codecString);
          }
          if (typeof parsed?.data?.bitrate === 'number') {
            if (session.activeBitrate !== parsed.data.bitrate) {
              // Reset GOP cache saat bitrate/resolusi berpindah (SD <-> HD) agar late joiner mendapat GOP baru
              session.gopPackets = [];
              session.gopBytes = 0;
              session.lastConfigPacket = null;
            }
            session.activeBitrate = parsed.data.bitrate;
          }
        }

        for (const viewer of session.rawViewers) {
          this._safeSendWs(viewer, text, false);
        }
        return;
      }

      const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
      session.bytesIn += buf.length;
      session.state = 'live';

      const header = parseBinaryPacketHeader(buf);
      if (header) {
        if (header.packetType === PACKET_TYPE_AUDIO_CONFIG) {
          session.lastAudioConfigPacket = buf;
          for (const viewer of session.audioViewers) {
            this._safeSendWs(viewer, buf, true);
          }
          return;
        }
        if (header.packetType === PACKET_TYPE_AUDIO) {
          for (const viewer of session.audioViewers) {
            this._safeSendWs(viewer, buf, true);
          }
          return;
        }

        if (header.packetType === PACKET_TYPE_CONFIG) {
          // Jika SPS/PPS/VPS berubah (perubahan resolusi SD <-> HD), kosongkan GOP cache lama agar tidak tercampur
          if (!session.lastConfigPacket || Buffer.compare(session.lastConfigPacket, buf) !== 0) {
            session.gopPackets = [];
            session.gopBytes = 0;
          }
          session.lastConfigPacket = buf;
        } else if (header.packetType === PACKET_TYPE_VIDEO) {
          session.framesIn += 1;
          if (header.isKeyFrame) {
            session.gopPackets = [buf];
            session.gopBytes = buf.length;
          } else if (session.gopPackets.length > 0) {
            if (
              session.gopPackets.length < this.maxGopFrames &&
              session.gopBytes + buf.length <= this.maxGopBytes
            ) {
              session.gopPackets.push(buf);
              session.gopBytes += buf.length;
            }
          }
        }

        // Feed raw Annex-B elementary stream ke compat FFmpeg jika ada viewer MJPEG
        if (session.compatViewers.size > 0) {
          this._ensureCompatTranscoder(session);
          this._writeCompatElementary(session, header);
        }
      }

      // Broadcast zero-copy binary video packet ke seluruh raw WebCodecs viewers
      for (const viewer of session.rawViewers) {
        this._safeSendWs(viewer, buf, true);
      }
    });

    ws.on('error', (err) => {
      if (session.state === 'closed') return;
      if (this.logger) {
        this.logger.warn('Live stream upstream error', {
          streamKey: session.key,
          reason: err.code || err.message,
        });
      }
      this._closeStream(
        session,
        'UPSTREAM_ERROR',
        'Koneksi ke kamera terputus. Coba buka kembali beberapa saat lagi.'
      );
    });

    ws.on('close', (code) => {
      if (session.state === 'closed') return;
      this._closeStream(
        session,
        'UPSTREAM_CLOSED',
        `Stream kamera berakhir dari perangkat (kode ${code || 1000}).`
      );
    });
  }

  _viewerCount(session) {
    return session.rawViewers.size + session.compatViewers.size;
  }

  _safeSendWs(ws, payload, isBinary) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    // Backpressure guard: drop non-critical video frame if viewer socket buffer > 1 MB
    if (isBinary && ws.bufferedAmount > 1024 * 1024) return;
    try {
      ws.send(payload, { binary: isBinary });
    } catch {}
  }

  _broadcastControl(session, obj) {
    const text = JSON.stringify(obj);
    for (const viewer of session.rawViewers) {
      this._safeSendWs(viewer, text, false);
    }
  }

  attachRawViewer({ imei, channel, streamType, audio = false, clientWs, userId = '' }) {
    const session = this._getOrCreateStream({ imei, channel, streamType, userId });
    if (this._viewerCount(session) >= this.maxViewersPerStream) {
      this._safeSendWs(
        clientWs,
        JSON.stringify({
          type: 'STREAM_ERROR',
          code: 'MAX_VIEWERS',
          message: 'Jumlah penonton kamera ini sudah mencapai batas maksimal.',
        }),
        false
      );
      try {
        clientWs.close(1008, 'Max viewers reached');
      } catch {}
      return null;
    }

    session.rawViewers.add(clientWs);
    if (audio) {
      session.audioViewers.add(clientWs);
      this._syncUpstreamAudio(session);
    }

    // Kirim metadata status & cached GOP agar viewer ke-2 dst. langsung tampil instan
    this._safeSendWs(
      clientWs,
      JSON.stringify({
        type: 'STREAM_STATUS',
        status: session.state,
        viewers: this._viewerCount(session),
        channel: session.channel,
        streamType: session.streamType,
        audio: session.audioViewers.has(clientWs),
        shared: this._viewerCount(session) > 1,
      }),
      false
    );
    if (session.lastMimeJson) {
      this._safeSendWs(clientWs, session.lastMimeJson, false);
    }
    if (session.lastConfigPacket) {
      this._safeSendWs(clientWs, session.lastConfigPacket, true);
    }
    for (const pkt of session.gopPackets) {
      this._safeSendWs(clientWs, pkt, true);
    }
    if (audio) {
      if (session.lastAudioMimeJson) {
        this._safeSendWs(clientWs, session.lastAudioMimeJson, false);
      }
      if (session.lastAudioConfigPacket) {
        this._safeSendWs(clientWs, session.lastAudioConfigPacket, true);
      }
    }

    // Beri tahu viewer lain jumlah penonton terbaru
    this._broadcastControl(session, {
      type: 'VIEWER_COUNT',
      viewers: this._viewerCount(session),
    });

    if (this.logger) {
      this.logger.info('Live stream viewer attached', {
        streamKey: session.key,
        userId,
        mode: 'raw',
        audio: Boolean(audio),
        viewers: this._viewerCount(session),
      });
    }

    let detached = false;
    const detach = () => {
      if (detached) return;
      detached = true;
      session.rawViewers.delete(clientWs);
      if (session.audioViewers.delete(clientWs)) {
        this._syncUpstreamAudio(session);
      }
      this._onViewerDetached(session, userId, 'raw');
    };

    clientWs.on('close', detach);
    clientWs.on('error', detach);
    clientWs.on('message', (msg) => {
      try {
        const parsed = JSON.parse(String(msg));
        if (parsed?.type === 'PING') {
          this._safeSendWs(
            clientWs,
            JSON.stringify({ type: 'PONG', viewers: this._viewerCount(session), ts: Date.now() }),
            false
          );
        } else if (parsed?.type === 'SET_AUDIO') {
          const enableAudio = Boolean(parsed.enabled);
          if (enableAudio) {
            session.audioViewers.add(clientWs);
            if (session.lastAudioMimeJson) {
              this._safeSendWs(clientWs, session.lastAudioMimeJson, false);
            }
            if (session.lastAudioConfigPacket) {
              this._safeSendWs(clientWs, session.lastAudioConfigPacket, true);
            }
          } else {
            session.audioViewers.delete(clientWs);
          }
          this._syncUpstreamAudio(session);
        }
      } catch {}
    });

    return { session, detach };
  }

  attachCompatViewer({ imei, channel, streamType, res, userId = '' }) {
    const existing = this.streams.get(this._makeKey(imei, channel, streamType));
    const needsNewCompatProc = !existing || !existing.compatFfmpeg;
    if (needsNewCompatProc && this.activeCompatCount >= this.maxCompatTranscoders) {
      const err = new Error(
        `Batas maksimal ${this.maxCompatTranscoders} mode kompatibilitas (FFmpeg) aktif tercapai.`
      );
      err.statusCode = 429;
      err.code = 'COMPAT_LIMIT_REACHED';
      throw err;
    }

    const session = this._getOrCreateStream({ imei, channel, streamType, userId });
    if (this._viewerCount(session) >= this.maxViewersPerStream) {
      const err = new Error('Jumlah penonton kamera ini sudah mencapai batas maksimal.');
      err.statusCode = 429;
      err.code = 'VIEWER_LIMIT_REACHED';
      throw err;
    }

    res.writeHead(200, {
      'Content-Type': 'multipart/x-mixed-replace; boundary=msdframe',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      Pragma: 'no-cache',
      Connection: 'close',
      'X-Accel-Buffering': 'no',
    });
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    session.compatViewers.add(res);
    this._ensureCompatTranscoder(session);

    if (session.compatLastJpeg) {
      this._writeJpegToRes(res, session.compatLastJpeg);
    }

    this._broadcastControl(session, {
      type: 'VIEWER_COUNT',
      viewers: this._viewerCount(session),
    });

    if (this.logger) {
      this.logger.info('Live stream viewer attached', {
        streamKey: session.key,
        userId,
        mode: 'compat_mjpeg',
        viewers: this._viewerCount(session),
      });
    }

    let detached = false;
    const detach = () => {
      if (detached) return;
      detached = true;
      session.compatViewers.delete(res);
      if (session.compatViewers.size === 0) {
        this._stopCompatTranscoder(session);
      }
      this._onViewerDetached(session, userId, 'compat_mjpeg');
    };

    res.on('close', detach);
    res.on('error', detach);
    return { session, detach };
  }

  _ensureCompatTranscoder(session) {
    if (session.compatFfmpeg || session.state === 'closed') return;
    if (this.activeCompatCount >= this.maxCompatTranscoders) return;

    const inputFormat = session.codecKind === 'h264' ? 'h264' : 'hevc';
    const args = [
      '-loglevel',
      'error',
      '-fflags',
      'nobuffer+discardcorrupt',
      '-flags',
      'low_delay',
      '-f',
      inputFormat,
      '-i',
      'pipe:0',
      '-vf',
      'fps=10,scale=720:-2',
      '-q:v',
      '7',
      '-f',
      'image2pipe',
      '-vcodec',
      'mjpeg',
      'pipe:1',
    ];

    let proc;
    try {
      proc = this.spawnProcess(this.ffmpegBin, args, { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      if (this.logger) {
        this.logger.error('Failed to spawn live compat ffmpeg', {
          streamKey: session.key,
          err,
        });
      }
      return;
    }

    this.activeCompatCount += 1;
    session.compatFfmpeg = proc;
    session.compatMjpegBuffer = Buffer.alloc(0);

    // Seed FFmpeg dengan config + keyframe yang sudah ada agar langsung decode
    if (session.lastConfigPacket) {
      const cfg = parseBinaryPacketHeader(session.lastConfigPacket);
      if (cfg) this._safeWriteStdin(proc, cfg.payload);
    }
    for (const pkt of session.gopPackets) {
      const h = parseBinaryPacketHeader(pkt);
      if (h) this._safeWriteStdin(proc, h.payload);
    }

    const SOI = Buffer.from([0xff, 0xd8]);
    const EOI = Buffer.from([0xff, 0xd9]);

    proc.stdout.on('data', (chunk) => {
      if (session.compatFfmpeg !== proc) return;
      session.compatMjpegBuffer = Buffer.concat([session.compatMjpegBuffer, chunk]);
      // Guard buffer max 2 MB agar bebas OOM
      if (session.compatMjpegBuffer.length > 2 * 1024 * 1024) {
        session.compatMjpegBuffer = Buffer.alloc(0);
        return;
      }
      while (true) {
        const start = session.compatMjpegBuffer.indexOf(SOI);
        if (start === -1) {
          session.compatMjpegBuffer = Buffer.alloc(0);
          break;
        }
        const end = session.compatMjpegBuffer.indexOf(EOI, start + 2);
        if (end === -1) {
          if (start > 0) session.compatMjpegBuffer = session.compatMjpegBuffer.subarray(start);
          break;
        }
        const jpeg = session.compatMjpegBuffer.subarray(start, end + 2);
        session.compatMjpegBuffer = session.compatMjpegBuffer.subarray(end + 2);
        session.compatLastJpeg = jpeg;
        for (const res of session.compatViewers) {
          this._writeJpegToRes(res, jpeg);
        }
      }
    });

    proc.stdin.on('error', () => {});
    proc.on('exit', () => {
      if (session.compatFfmpeg === proc) {
        session.compatFfmpeg = null;
        this.activeCompatCount = Math.max(0, this.activeCompatCount - 1);
      }
    });
    proc.on('error', () => {
      if (session.compatFfmpeg === proc) {
        session.compatFfmpeg = null;
        this.activeCompatCount = Math.max(0, this.activeCompatCount - 1);
      }
    });
  }

  _writeCompatElementary(session, header) {
    if (!session.compatFfmpeg) return;
    if (header.packetType === PACKET_TYPE_CONFIG || header.packetType === PACKET_TYPE_VIDEO) {
      this._safeWriteStdin(session.compatFfmpeg, header.payload);
    }
  }

  _safeWriteStdin(proc, buf) {
    if (!proc || !proc.stdin || proc.stdin.destroyed || !proc.stdin.writable) return;
    try {
      proc.stdin.write(buf);
    } catch {}
  }

  _writeJpegToRes(res, jpeg) {
    if (!res || res.writableEnded || res.destroyed) return;
    try {
      res.write(`--msdframe\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpeg.length}\r\n\r\n`);
      res.write(jpeg);
      res.write('\r\n');
    } catch {}
  }

  _stopCompatTranscoder(session) {
    const proc = session.compatFfmpeg;
    if (!proc) return;
    session.compatFfmpeg = null;
    this.activeCompatCount = Math.max(0, this.activeCompatCount - 1);
    try {
      if (proc.stdin && !proc.stdin.destroyed) proc.stdin.end();
    } catch {}
    try {
      proc.kill('SIGKILL');
    } catch {}
  }

  _onViewerDetached(session, userId, mode) {
    const remaining = this._viewerCount(session);
    if (this.logger) {
      this.logger.info('Live stream viewer detached', {
        streamKey: session.key,
        userId,
        mode,
        remainingViewers: remaining,
      });
    }
    if (remaining > 0) {
      this._broadcastControl(session, { type: 'VIEWER_COUNT', viewers: remaining });
      return;
    }

    // Viewer terakhir keluar -> tutup upstream WS setelah grace period singkat (hemat kuota GSM!)
    if (this.graceCloseMs === 0) {
      this._closeStream(session, 'NO_VIEWERS', 'Semua penonton menutup live view.');
      return;
    }
    if (session.graceTimer) clearTimeout(session.graceTimer);
    session.graceTimer = setTimeout(() => {
      session.graceTimer = null;
      if (this._viewerCount(session) === 0) {
        this._closeStream(session, 'NO_VIEWERS', 'Semua penonton menutup live view.');
      }
    }, this.graceCloseMs);
    if (session.graceTimer.unref) session.graceTimer.unref();
  }

  _closeStream(session, reasonCode, reasonMessage) {
    if (session.state === 'closed') return;
    session.state = 'closed';
    this.streams.delete(session.key);

    if (session.graceTimer) {
      clearTimeout(session.graceTimer);
      session.graceTimer = null;
    }
    if (session.stallTimer) {
      clearInterval(session.stallTimer);
      session.stallTimer = null;
    }

    this._stopCompatTranscoder(session);

    if (session.upstreamWs) {
      try {
        session.upstreamWs.terminate
          ? session.upstreamWs.terminate()
          : session.upstreamWs.close();
      } catch {}
      session.upstreamWs = null;
    }

    const errMsg = JSON.stringify({
      type: 'STREAM_CLOSED',
      code: reasonCode,
      message: reasonMessage,
    });
    for (const viewer of session.rawViewers) {
      this._safeSendWs(viewer, errMsg, false);
      try {
        viewer.close(1000, reasonCode);
      } catch {}
    }
    session.rawViewers.clear();
    session.audioViewers.clear();

    for (const res of session.compatViewers) {
      try {
        if (!res.writableEnded) res.end();
      } catch {}
    }
    session.compatViewers.clear();

    if (this.logger) {
      this.logger.info('Live stream stopped', {
        streamKey: session.key,
        reasonCode,
        durationSec: Math.round((Date.now() - session.createdAt) / 1000),
        bytesInKb: Math.round(session.bytesIn / 1024),
        framesIn: session.framesIn,
      });
    }
  }

  stopAll() {
    for (const session of Array.from(this.streams.values())) {
      this._closeStream(session, 'SERVER_SHUTDOWN', 'Server sedang dimuat ulang.');
    }
  }

  getStats() {
    let totalViewers = 0;
    const streams = [];
    for (const s of this.streams.values()) {
      const viewers = this._viewerCount(s);
      totalViewers += viewers;
      streams.push({
        imei: s.imei,
        channel: s.channel,
        streamType: s.streamType === 0 ? 'main' : 'sub',
        activeBitrate: s.activeBitrate,
        audioActive: s.audioUpstreamEnabled,
        state: s.state,
        codec: s.codecString || s.codecKind,
        viewers,
        audioViewers: s.audioViewers.size,
        compatViewers: s.compatViewers.size,
        uptimeSec: Math.round((Date.now() - s.createdAt) / 1000),
        bytesInKb: Math.round(s.bytesIn / 1024),
        framesIn: s.framesIn,
      });
    }
    return {
      activeStreams: this.streams.size,
      totalViewers,
      compatTranscoders: this.activeCompatCount,
      maxConcurrentStreams: this.maxConcurrentStreams,
      maxStreamsPerAccount: this.maxStreamsPerAccount,
      maxCompatTranscoders: this.maxCompatTranscoders,
      streams,
    };
  }
}

module.exports = {
  LiveStreamManager,
  deriveDefaultDvrWsUrl,
  buildUpstreamStreamUrl,
  parseBinaryPacketHeader,
  detectCodecKind,
  PACKET_TYPE_CONFIG,
  PACKET_TYPE_VIDEO,
  PACKET_TYPE_AUDIO_CONFIG,
  PACKET_TYPE_AUDIO,
  BINARY_HEADER_BYTES,
};
