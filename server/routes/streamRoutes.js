'use strict';

const { corsHeaders, securityHeaders } = require('../httpUtils');

function createStreamRoutes() {
  return async function handleStreamRoutes({ req, res, pathname, session, bridge, sseClients }) {
    if (req.method !== 'GET' || pathname !== '/api/stream') {
      return false;
    }

    res.writeHead(
      200,
      {
        ...securityHeaders(req, { isHtml: false }),
        ...corsHeaders(req, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
          ...(req.requestId ? { 'X-Request-Id': req.requestId } : {}),
        }),
      }
    );
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    let closed = false;
    const client = { res, cleanup: () => {} };

    // PERF-BE-04: Safe SSE write dengan pengecekan writableEnded/destroyed & backpressure guard
    const safeWrite = (chunk) => {
      if (closed || res.writableEnded || res.destroyed) {
        client.cleanup();
        return false;
      }
      // Backpressure guard: bila buffer socket menumpuk > 2 MB (koneksi klien macet/half-open), putuskan bersih
      if (typeof res.writableLength === 'number' && res.writableLength > 2 * 1024 * 1024) {
        client.cleanup();
        try {
          res.destroy();
        } catch {}
        return false;
      }
      try {
        res.write(chunk);
        return true;
      } catch {
        client.cleanup();
        return false;
      }
    };

    // Padding awal 2 KB mencegah buffering proxy mobile / Cloudflare sebelum event pertama dikirim
    safeWrite(`:${' '.repeat(2048)}\n\n`);

    const writeSse = (eventName, data) => {
      safeWrite(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    writeSse('connected', {
      source: session.serverUrl,
      userId: session.userId,
      serverTime: new Date().toISOString(),
    });

    const onAlarm = (alarm) => writeSse('alarm', alarm);
    const onAlarmUpdated = (p) => writeSse('alarm_updated', p);
    const onFleetUpdate = (p) => writeSse('fleet_update', p);

    bridge.on('alarm', onAlarm);
    bridge.on('alarm_updated', onAlarmUpdated);
    bridge.on('fleet_update', onFleetUpdate);

    const hb = setInterval(() => {
      safeWrite(`: hb ${Date.now()}\n\n`);
    }, 10000);
    if (typeof hb.unref === 'function') hb.unref();

    client.cleanup = () => {
      if (closed) return;
      closed = true;
      clearInterval(hb);
      bridge.off('alarm', onAlarm);
      bridge.off('alarm_updated', onAlarmUpdated);
      bridge.off('fleet_update', onFleetUpdate);
      sseClients.delete(client);
    };
    sseClients.add(client);
    req.on('close', client.cleanup);
    res.on('close', client.cleanup);
    res.on('error', client.cleanup);
    return true;
  };
}

module.exports = { createStreamRoutes };
