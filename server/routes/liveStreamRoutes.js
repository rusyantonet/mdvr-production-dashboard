'use strict';

const WebSocket = require('ws');
const { sendJson } = require('../httpUtils');

function parseStreamParams(urlObj) {
  const imei = String(urlObj.searchParams.get('imei') || '').trim();
  const channelRaw = Number(urlObj.searchParams.get('ch') || urlObj.searchParams.get('channel') || 1);
  const channel = Number.isFinite(channelRaw) ? Math.max(1, Math.min(16, Math.round(channelRaw))) : 1;
  const streamParam = String(urlObj.searchParams.get('stream') || 'sub').toLowerCase();
  // Default: Sub-Stream (1) hemat kuota GSM; 'main' atau '0' untuk HD
  const streamType = streamParam === 'main' || streamParam === '0' || streamParam === 'hd' ? 0 : 1;
  const audioParam = String(urlObj.searchParams.get('audio') || '0').toLowerCase();
  const audio = audioParam === '1' || audioParam === 'true' || audioParam === 'on';
  return { imei, channel, streamType, audio };
}

function rejectUpgrade(socket, statusCode, statusText, message) {
  try {
    const body = JSON.stringify({ error: message || statusText });
    socket.write(
      `HTTP/1.1 ${statusCode} ${statusText}\r\n` +
        'Content-Type: application/json; charset=utf-8\r\n' +
        `Content-Length: ${Buffer.byteLength(body)}\r\n` +
        'Connection: close\r\n\r\n' +
        body
    );
  } catch {}
  try {
    socket.destroy();
  } catch {}
}

function createLiveStreamRoutes({ sessionManager, liveStreamManager, logger }) {
  const wss = new WebSocket.Server({ noServer: true, maxPayload: 16 * 1024 });

  // HTTP Routes (/api/live-stream/status & /api/live-stream/mjpeg fallback)
  async function handleLiveStreamHttp({ req, res, urlObj, pathname, session, bridge }) {
    if (!pathname.startsWith('/api/live-stream')) return false;

    if (req.method === 'GET' && pathname === '/api/live-stream/status') {
      const allowedImeis = new Set(bridge.devices.map((d) => d.imei));
      const fullStats = liveStreamManager.getStats();
      const scopedStreams = fullStats.streams.filter((s) => allowedImeis.has(s.imei));
      const accountActiveStreams =
        typeof liveStreamManager.countStreamsForAccount === 'function'
          ? liveStreamManager.countStreamsForAccount(session.userId)
          : scopedStreams.length;
      sendJson(
        res,
        200,
        {
          activeStreams: scopedStreams.length,
          accountActiveStreams,
          maxStreamsPerAccount: fullStats.maxStreamsPerAccount ?? 16,
          globalActiveStreams: fullStats.activeStreams ?? scopedStreams.length,
          maxConcurrentStreams: fullStats.maxConcurrentStreams ?? 32,
          activeCompatTranscoders: fullStats.compatTranscoders ?? 0,
          maxCompatTranscoders: fullStats.maxCompatTranscoders ?? 2,
          streams: scopedStreams,
        },
        { 'Cache-Control': 'no-store' },
        req
      );
      return true;
    }

    // Compatibility Fallback MJPEG (dipakai otomatis bila browser tidak mendukung WebCodecs / non-HTTPS)
    if (req.method === 'GET' && pathname === '/api/live-stream/mjpeg') {
      const { imei, channel, streamType, audio } = parseStreamParams(urlObj);
      if (!imei) {
        sendJson(res, 400, { error: 'Parameter imei wajib diisi.' }, {}, req);
        return true;
      }
      const owned = bridge.devices.find((d) => d.imei === imei);
      if (!owned) {
        sendJson(res, 403, { error: 'Akses ditolak: unit bukan milik akun aktif.' }, {}, req);
        return true;
      }
      if (!owned.online) {
        sendJson(
          res,
          409,
          { code: 'OFFLINE', error: 'Unit sedang offline. Live kamera hanya tersedia untuk unit online.' },
          {},
          req
        );
        return true;
      }
      if (owned.accOn !== true) {
        sendJson(
          res,
          409,
          {
            code: 'ACC_OFF',
            error: 'Status ACC unit OFF. Live kamera hanya dapat dijalankan saat ACC ON.',
          },
          {},
          req
        );
        return true;
      }

      try {
        liveStreamManager.attachCompatViewer({
          imei,
          channel,
          streamType,
          res,
          userId: session.userId,
        });
      } catch (err) {
        const code = err.statusCode || 500;
        if (!res.headersSent) {
          sendJson(
            res,
            code,
            { code: err.code || 'STREAM_ERROR', error: err.message || 'Gagal membuka live stream.' },
            {},
            req
          );
        }
      }
      return true;
    }

    return false;
  }

  // WebSocket Upgrade Handler (/api/live-stream/ws)
  function handleUpgrade(req, socket, head) {
    let urlObj;
    try {
      urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request', 'URL tidak valid');
      return;
    }

    const pathname = urlObj.pathname.replace(/\/+$/, '') || '/';
    if (pathname !== '/api/live-stream/ws') {
      rejectUpgrade(socket, 404, 'Not Found', 'Endpoint WebSocket tidak ditemukan');
      return;
    }

    // Validasi sesi login cookie ms06_sid (identik dengan REST API)
    const session = sessionManager.getSessionFromRequest(req);
    if (!session) {
      rejectUpgrade(socket, 401, 'Unauthorized', 'Sesi tidak valid atau telah berakhir');
      return;
    }

    const { imei, channel, streamType, audio } = parseStreamParams(urlObj);
    if (!imei) {
      rejectUpgrade(socket, 400, 'Bad Request', 'Parameter imei wajib diisi');
      return;
    }

    const owned = session.bridge.devices.find((d) => d.imei === imei);
    if (!owned) {
      rejectUpgrade(socket, 403, 'Forbidden', 'Akses ditolak: unit bukan milik akun aktif');
      return;
    }
    if (!owned.online) {
      rejectUpgrade(socket, 409, 'Conflict', 'Unit sedang offline');
      return;
    }
    if (owned.accOn !== true) {
      rejectUpgrade(
        socket,
        409,
        'Conflict',
        'Status ACC unit OFF. Live kamera hanya dapat dijalankan saat ACC ON.'
      );
      return;
    }

    wss.handleUpgrade(req, socket, head, (clientWs) => {
      try {
        liveStreamManager.attachRawViewer({
          imei,
          channel,
          streamType,
          audio,
          clientWs,
          userId: session.userId,
        });
      } catch (err) {
        if (logger) {
          logger.warn('Live stream raw viewer rejected', {
            imei,
            userId: session.userId,
            error: err.message,
          });
        }
        try {
          clientWs.send(
            JSON.stringify({
              type: 'STREAM_ERROR',
              code: err.code || 'LIMIT_REACHED',
              message: err.message || 'Gagal memulai live stream.',
            })
          );
          clientWs.close(1008, 'Stream rejected');
        } catch {}
      }
    });
  }

  function closeWss() {
    try {
      wss.close();
    } catch {}
  }

  return {
    handleLiveStreamHttp,
    handleUpgrade,
    closeWss,
  };
}

module.exports = {
  createLiveStreamRoutes,
  parseStreamParams,
};
