'use strict';

const { corsHeaders } = require('../httpUtils');

function createStreamRoutes() {
  return async function handleStreamRoutes({ req, res, pathname, session, bridge, sseClients }) {
    if (req.method !== 'GET' || pathname !== '/api/stream') {
      return false;
    }

    res.writeHead(
      200,
      corsHeaders(req, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...(req.requestId ? { 'X-Request-Id': req.requestId } : {}),
      })
    );
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }
    // Padding awal 2 KB mencegah buffering proxy mobile / Cloudflare sebelum event pertama dikirim
    res.write(`:${' '.repeat(2048)}\n\n`);

    const writeSse = (eventName, data) => {
      res.write(`event: ${eventName}\n`);
      res.write(`data: ${JSON.stringify(data)}\n\n`);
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

    const hb = setInterval(() => res.write(`: hb ${Date.now()}\n\n`), 10000);
    const client = { res, cleanup: null };
    client.cleanup = () => {
      clearInterval(hb);
      bridge.off('alarm', onAlarm);
      bridge.off('alarm_updated', onAlarmUpdated);
      bridge.off('fleet_update', onFleetUpdate);
      sseClients.delete(client);
    };
    sseClients.add(client);
    req.on('close', client.cleanup);
    return true;
  };
}

module.exports = { createStreamRoutes };
