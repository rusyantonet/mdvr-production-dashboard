'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const tls = require('tls');
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const {
  LiveStreamManager,
  deriveDefaultDvrWsUrl,
  buildUpstreamStreamUrl,
  parseBinaryPacketHeader,
  detectCodecKind,
  PACKET_TYPE_CONFIG,
  PACKET_TYPE_VIDEO,
  PACKET_TYPE_AUDIO_CONFIG,
  PACKET_TYPE_AUDIO,
} = require('../server/liveStreamManager');
const { createLiveStreamRoutes } = require('../server/routes/liveStreamRoutes');

class FakeWs extends EventEmitter {
  constructor() {
    super();
    this.readyState = 1; // WebSocket.OPEN
    this.bufferedAmount = 0;
    this.sent = [];
    this.terminated = false;
    this.closed = false;
  }
  send(data, opts = {}) {
    this.sent.push({ data, binary: Boolean(opts.binary) });
  }
  close(code = 1000) {
    this.closed = true;
    this.readyState = 3;
    this.emit('close', code);
  }
  terminate() {
    this.terminated = true;
    this.readyState = 3;
  }
}

function makeBinaryPacket(type, isKey, tsUs, payloadBytes) {
  const header = Buffer.alloc(10);
  header[0] = type;
  header[1] = isKey ? 1 : 0;
  header.writeBigUInt64BE(BigInt(tsUs), 2);
  return Buffer.concat([header, Buffer.from(payloadBytes)]);
}

test('liveStreamManager: URL builders and 10-byte binary header parser work accurately', () => {
  assert.equal(
    deriveDefaultDvrWsUrl('https://msd.snctechnologies.com:37495'),
    'wss://msd.snctechnologies.com:34011'
  );
  assert.equal(
    buildUpstreamStreamUrl({
      dvrWsUrl: 'wss://msd.snctechnologies.com:34011',
      imei: '867934089103115',
      channel: 1,
      streamType: 1,
    }),
    'wss://msd.snctechnologies.com:34011/2/867934089103115/1/0/1/0/1/0/2/0'
  );
  assert.equal(
    buildUpstreamStreamUrl({
      dvrWsUrl: 'wss://msd.snctechnologies.com:34011',
      imei: '867934089103115',
      channel: 2,
    }),
    'wss://msd.snctechnologies.com:34011/2/867934089103115/2/0/1/0/1/0/2/0'
  );

  const pkt = makeBinaryPacket(PACKET_TYPE_VIDEO, true, 18000024, [0x00, 0x00, 0x00, 0x01, 0x26]);
  const parsed = parseBinaryPacketHeader(pkt);
  assert.equal(parsed.packetType, PACKET_TYPE_VIDEO);
  assert.equal(parsed.isKeyFrame, true);
  assert.equal(parsed.timestampUs, 18000024);
  assert.equal(parsed.payload.length, 5);
  assert.equal(detectCodecKind('hvc1.1.68480.L0'), 'hevc');
  assert.equal(detectCodecKind('avc1.4D401F'), 'h264');
});

test('liveStreamManager: shares 1 upstream WS across multiple viewers and replays GOP to late joiner', () => {
  const createdUpstreams = [];
  const mgr = new LiveStreamManager({
    dvrWsUrl: 'wss://example.invalid:34011',
    graceCloseMs: 0,
    createUpstreamWs: (url) => {
      const ws = new FakeWs();
      ws.url = url;
      createdUpstreams.push(ws);
      return ws;
    },
  });

  const viewer1 = new FakeWs();
  mgr.attachRawViewer({ imei: '867934089103115', channel: 1, streamType: 1, clientWs: viewer1, userId: 'u1' });
  assert.equal(createdUpstreams.length, 1);

  const upstream = createdUpstreams[0];
  upstream.emit('open');
  const mimeText = JSON.stringify({ type: 'VIDEO_MIME', data: { bitrate: 1, data: 'hvc1.1.68480.L0' } });
  const cfgPkt = makeBinaryPacket(PACKET_TYPE_CONFIG, true, 0, [0, 0, 0, 1, 0x40, 0x01]);
  const keyPkt = makeBinaryPacket(PACKET_TYPE_VIDEO, true, 40000, [0, 0, 0, 1, 0x26, 0x01]);
  const deltaPkt = makeBinaryPacket(PACKET_TYPE_VIDEO, false, 80000, [0, 0, 0, 1, 0x02, 0x01]);

  upstream.emit('message', Buffer.from(mimeText), false);
  upstream.emit('message', cfgPkt, true);
  upstream.emit('message', keyPkt, true);
  upstream.emit('message', deltaPkt, true);

  // Viewer 2 joins the same (imei, ch, streamType): must reuse upstream #1 and receive cached init + GOP!
  const viewer2 = new FakeWs();
  mgr.attachRawViewer({ imei: '867934089103115', channel: 1, streamType: 1, clientWs: viewer2, userId: 'u2' });
  assert.equal(createdUpstreams.length, 1, 'must NOT open a second upstream WS for shared stream');
  assert.equal(mgr.getStats().totalViewers, 2);

  const v2Texts = viewer2.sent.filter((s) => !s.binary).map((s) => String(s.data));
  const v2Bins = viewer2.sent.filter((s) => s.binary);
  assert.ok(v2Texts.some((t) => t.includes('hvc1.1.68480.L0')), 'late joiner must receive VIDEO_MIME');
  assert.equal(v2Bins.length, 3, 'late joiner must receive cached config + keyframe + delta');

  // Viewer 1 leaves -> upstream stays alive for Viewer 2
  viewer1.close();
  assert.equal(upstream.terminated, false);
  assert.equal(mgr.getStats().activeStreams, 1);
  assert.equal(mgr.getStats().totalViewers, 1);

  // Viewer 2 (last viewer) leaves -> upstream terminates immediately (graceCloseMs=0)
  viewer2.close();
  assert.equal(upstream.terminated, true);
  assert.equal(mgr.getStats().activeStreams, 0);
  mgr.stopAll();
});

test('liveStreamManager: enforces maxConcurrentStreams guardrail', () => {
  const mgr = new LiveStreamManager({
    dvrWsUrl: 'wss://example.invalid:34011',
    maxConcurrentStreams: 2,
    graceCloseMs: 0,
    createUpstreamWs: () => new FakeWs(),
  });

  mgr.attachRawViewer({ imei: '111', channel: 1, streamType: 1, clientWs: new FakeWs() });
  mgr.attachRawViewer({ imei: '222', channel: 1, streamType: 1, clientWs: new FakeWs() });

  assert.throws(
    () => mgr.attachRawViewer({ imei: '333', channel: 1, streamType: 1, clientWs: new FakeWs() }),
    (err) => err && err.statusCode === 429
  );
  mgr.stopAll();
});

test('liveStreamManager: sends SWITCH_BITRATE=0 for HD, toggles SWITCH_AUDIO dynamically, and enforces per-account quota', () => {
  const upstreams = [];
  const mgr = new LiveStreamManager({
    dvrWsUrl: 'wss://example.invalid:34011',
    maxConcurrentStreams: 6,
    maxStreamsPerAccount: 1,
    graceCloseMs: 0,
    createUpstreamWs: () => {
      const ws = new FakeWs();
      upstreams.push(ws);
      return ws;
    },
  });

  // Account A opens HD (streamType=0) with audio=true
  const v1 = new FakeWs();
  mgr.attachRawViewer({
    imei: '867934089103115',
    channel: 1,
    streamType: 0,
    audio: true,
    clientWs: v1,
    userId: 'custA',
  });
  const up = upstreams[0];
  up.emit('open');

  const sentCmds = up.sent.map((s) => JSON.parse(String(s.data)));
  assert.ok(
    sentCmds.some((c) => c.type === 'SWITCH_BITRATE' && c.data?.bitrate === 0),
    'must send SWITCH_BITRATE=0 on open for HD stream'
  );
  assert.ok(
    sentCmds.some((c) => c.type === 'SWITCH_AUDIO' && c.data?.audio === 1),
    'must send SWITCH_AUDIO=1 when audio viewer attached'
  );

  // Upstream emits AUDIO_MIME + 0x03 AudioSpecificConfig + 0x04 audio frame
  const audioMime = JSON.stringify({ type: 'AUDIO_MIME', data: { data: 'mp4a.40.2' } });
  const audioCfg = makeBinaryPacket(PACKET_TYPE_AUDIO_CONFIG, true, 0, [0x15, 0x88]);
  const audioFrm = makeBinaryPacket(PACKET_TYPE_AUDIO, false, 6760000, [0x01, 0x04, 0x9f]);
  up.emit('message', Buffer.from(audioMime), false);
  up.emit('message', audioCfg, true);
  up.emit('message', audioFrm, true);

  // Viewer 2 joins same stream muted (audio=false) -> must NOT receive audio packets until unmuting
  const v2 = new FakeWs();
  mgr.attachRawViewer({
    imei: '867934089103115',
    channel: 1,
    streamType: 0,
    audio: false,
    clientWs: v2,
    userId: 'custA',
  });
  assert.equal(
    v2.sent.filter((s) => s.binary && s.data[0] === PACKET_TYPE_AUDIO_CONFIG).length,
    0,
    'muted viewer must not receive audio config'
  );

  // Viewer 1 mutes -> no audioViewers left -> upstream receives SWITCH_AUDIO=0
  v1.emit('message', Buffer.from(JSON.stringify({ type: 'SET_AUDIO', enabled: false })));
  const lastCmd = JSON.parse(String(up.sent[up.sent.length - 1].data));
  assert.deepEqual(lastCmd, { type: 'SWITCH_AUDIO', data: { audio: 0 } });

  // Account A tries to open a 2nd distinct stream -> blocked by maxStreamsPerAccount=1 (429)
  assert.throws(
    () =>
      mgr.attachRawViewer({
        imei: '999999999999999',
        channel: 1,
        streamType: 1,
        clientWs: new FakeWs(),
        userId: 'custA',
      }),
    (err) => err && err.statusCode === 429
  );

  // Account B opens its own stream -> allowed!
  mgr.attachRawViewer({
    imei: '999999999999999',
    channel: 1,
    streamType: 1,
    clientWs: new FakeWs(),
    userId: 'custB',
  });
  assert.equal(mgr.getStats().activeStreams, 2);
  mgr.stopAll();
});

test('liveStreamRoutes: rejects MJPEG and WS upgrade with 409 Conflict unless unit is online AND ACC ON', async () => {
  const compatCalls = [];
  const fakeBridge = {
    devices: [
      { imei: '1001', online: true, accOn: false },
      { imei: '1002', online: true, accOn: null },
      { imei: '1003', online: true, accOn: true },
    ],
  };
  const fakeSession = { userId: 'ops1', bridge: fakeBridge };
  const routes = createLiveStreamRoutes({
    sessionManager: {
      getSessionFromRequest: () => fakeSession,
    },
    liveStreamManager: {
      getStats: () => ({ activeStreams: 0, maxConcurrentStreams: 6, streams: [] }),
      attachCompatViewer: (opts) => compatCalls.push(opts),
      attachRawViewer: () => {},
    },
  });

  function makeMockRes() {
    return {
      statusCode: null,
      headers: null,
      body: '',
      headersSent: false,
      writeHead(code, headers) {
        this.statusCode = code;
        this.headers = headers;
        this.headersSent = true;
      },
      end(chunk = '') {
        this.body += String(chunk);
      },
    };
  }

  // 1. HTTP MJPEG with online=true, accOn=false -> 409 Conflict
  const resOff = makeMockRes();
  await routes.handleLiveStreamHttp({
    req: { method: 'GET', headers: {} },
    res: resOff,
    urlObj: new URL('http://localhost/api/live-stream/mjpeg?imei=1001&ch=1'),
    pathname: '/api/live-stream/mjpeg',
    session: fakeSession,
    bridge: fakeBridge,
  });
  assert.equal(resOff.statusCode, 409);
  assert.match(resOff.body, /ACC/i);

  // 2. HTTP MJPEG with online=true, accOn=null (unknown) -> 409 Conflict
  const resNull = makeMockRes();
  await routes.handleLiveStreamHttp({
    req: { method: 'GET', headers: {} },
    res: resNull,
    urlObj: new URL('http://localhost/api/live-stream/mjpeg?imei=1002&ch=1'),
    pathname: '/api/live-stream/mjpeg',
    session: fakeSession,
    bridge: fakeBridge,
  });
  assert.equal(resNull.statusCode, 409);
  assert.match(resNull.body, /ACC/i);

  // 3. HTTP MJPEG with online=true, accOn=true -> allowed
  const resOn = makeMockRes();
  await routes.handleLiveStreamHttp({
    req: { method: 'GET', headers: {} },
    res: resOn,
    urlObj: new URL('http://localhost/api/live-stream/mjpeg?imei=1003&ch=1'),
    pathname: '/api/live-stream/mjpeg',
    session: fakeSession,
    bridge: fakeBridge,
  });
  assert.equal(compatCalls.length, 1);
  assert.equal(compatCalls[0].imei, '1003');

  // 4. WebSocket upgrade with online=true, accOn=false -> HTTP/1.1 409 Conflict + socket destroyed
  for (const imei of ['1001', '1002']) {
    let written = '';
    let destroyed = false;
    const mockSocket = {
      write(chunk) {
        written += String(chunk);
      },
      destroy() {
        destroyed = true;
      },
    };
    routes.handleUpgrade(
      { url: `/api/live-stream/ws?imei=${imei}&ch=1`, headers: { host: 'localhost:4000' } },
      mockSocket,
      Buffer.alloc(0)
    );
    assert.ok(written.startsWith('HTTP/1.1 409 Conflict'), `IMEI ${imei} must reject with 409 Conflict`);
    assert.match(written, /ACC/i);
    assert.equal(destroyed, true);
  }

  routes.closeWss();
});

test('liveStreamManager & routes: supports 16 concurrent multi-channel streams per account and exposes enriched /api/live-stream/status', async () => {
  const mgr = new LiveStreamManager({
    dvrWsUrl: 'wss://example.invalid:34011',
    maxConcurrentStreams: 32,
    maxStreamsPerAccount: 16,
    maxCompatTranscoders: 2,
    graceCloseMs: 0,
    createUpstreamWs: () => new FakeWs(),
  });

  // 4 unit x 4 channel (multi-channel dari unit yang sama) = 16 stream aktif untuk 1 akun
  for (let u = 1; u <= 4; u++) {
    for (let ch = 1; ch <= 4; ch++) {
      mgr.attachRawViewer({
        imei: `86790000000000${u}`,
        channel: ch,
        streamType: 1,
        clientWs: new FakeWs(),
        userId: 'ctrlroom',
      });
    }
  }
  assert.equal(mgr.countStreamsForAccount('ctrlroom'), 16);

  // Stream ke-17 untuk akun yang sama harus ditolak dengan ACCOUNT_LIMIT_REACHED (429)
  assert.throws(
    () =>
      mgr.attachRawViewer({
        imei: '867900000000005',
        channel: 1,
        streamType: 1,
        clientWs: new FakeWs(),
        userId: 'ctrlroom',
      }),
    (err) => err && err.statusCode === 429 && err.code === 'ACCOUNT_LIMIT_REACHED'
  );

  // Verifikasi payload /api/live-stream/status yang diperkaya
  const fakeBridge = {
    devices: [1, 2, 3, 4].map((u) => ({ imei: `86790000000000${u}`, online: true, accOn: true })),
  };
  const fakeSession = { userId: 'ctrlroom', bridge: fakeBridge };
  const routes = createLiveStreamRoutes({
    sessionManager: { getSessionFromRequest: () => fakeSession },
    liveStreamManager: mgr,
  });

  const res = {
    statusCode: null,
    body: '',
    writeHead(code) {
      this.statusCode = code;
    },
    end(chunk = '') {
      this.body += String(chunk);
    },
  };

  await routes.handleLiveStreamHttp({
    req: { method: 'GET', headers: {} },
    res,
    urlObj: new URL('http://localhost/api/live-stream/status'),
    pathname: '/api/live-stream/status',
    session: fakeSession,
    bridge: fakeBridge,
  });

  assert.equal(res.statusCode, 200);
  const payload = JSON.parse(res.body);
  assert.equal(payload.accountActiveStreams, 16);
  assert.equal(payload.maxStreamsPerAccount, 16);
  assert.equal(payload.globalActiveStreams, 16);
  assert.equal(payload.maxConcurrentStreams, 32);
  assert.equal(payload.activeCompatTranscoders, 0);
  assert.equal(payload.maxCompatTranscoders, 2);
  assert.equal(payload.streams.length, 16);

  routes.closeWss();
  mgr.stopAll();
});

test('liveStreamManager: loads MS06_CA_CERT_PATH and merges with Node root CAs for strict TLS DVR WebSocket', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'msd-live-ca-'));
  try {
    const caPath = path.join(tmpDir, 'ms06-ca.pem');
    const samplePem = '-----BEGIN CERTIFICATE-----\nTEST_INTERMEDIATE_CA\n-----END CERTIFICATE-----\n';
    fs.writeFileSync(caPath, samplePem);

    const mgr = new LiveStreamManager({
      dvrWsUrl: 'wss://msd.snctechnologies.com:34011',
      strictSsl: true,
      caCertPath: caPath,
    });
    assert.ok(Buffer.isBuffer(mgr.caCert));

    const wsOpts = mgr._buildUpstreamWsOptions();
    assert.equal(wsOpts.rejectUnauthorized, true);
    assert.ok(Array.isArray(wsOpts.ca));
    assert.equal(wsOpts.ca.length, tls.rootCertificates.length + 1);
    assert.equal(wsOpts.ca[wsOpts.ca.length - 1].toString('utf8').includes('TEST_INTERMEDIATE_CA'), true);

    // Without caCertPath, wsOpts.ca should remain undefined (uses default Node root CAs)
    const defaultMgr = new LiveStreamManager({
      dvrWsUrl: 'wss://msd.snctechnologies.com:34011',
      strictSsl: true,
    });
    assert.equal(defaultMgr._buildUpstreamWsOptions().ca, undefined);

    // Missing CA file throws explicit error
    assert.throws(
      () =>
        new LiveStreamManager({
          dvrWsUrl: 'wss://msd.snctechnologies.com:34011',
          strictSsl: true,
          caCertPath: path.join(tmpDir, 'does-not-exist.pem'),
        }),
      /MS06_CA_CERT_READ_FAILED/
    );

    // Ensure every LiveStreamManager instantiation in server/index.js forwards caCertPath
    const indexSrc = fs.readFileSync(path.resolve(__dirname, '..', 'server', 'index.js'), 'utf8');
    const blocks = indexSrc.split('new LiveStreamManager({').slice(1);
    assert.ok(blocks.length >= 2, 'Expected LiveStreamManager instantiations in server/index.js');
    for (const b of blocks) {
      const head = b.slice(0, 350);
      assert.equal(
        head.includes('caCertPath: config.MS06_CA_CERT_PATH'),
        true,
        'Every LiveStreamManager instantiation in server/index.js must pass caCertPath: config.MS06_CA_CERT_PATH'
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('liveStreamManager: SD <-> HD switch closes idle sibling immediately, sends SWITCH_BITRATE=0 only on HD (MDVR 300 safe), and resets GOP on config change', () => {
  const upstreams = [];
  const mgr = new LiveStreamManager({
    dvrWsUrl: 'wss://example.invalid:34011',
    graceCloseMs: 2000, // Keep realistic 2s grace window to verify immediate sibling eviction
    createUpstreamWs: () => {
      const ws = new FakeWs();
      upstreams.push(ws);
      return ws;
    },
  });

  // 1. Open SD (streamType=1) -> fresh WS MS06 starts at SD, no redundant SWITCH_BITRATE needed
  const vSd = new FakeWs();
  mgr.attachRawViewer({ imei: '867934089103115', channel: 1, streamType: 1, clientWs: vSd, userId: 'u1' });
  const upSd = upstreams[0];
  upSd.emit('open');
  const sdCmds = upSd.sent.map((s) => JSON.parse(String(s.data)));
  assert.equal(sdCmds.some((c) => c.type === 'SWITCH_BITRATE'), false);

  // Push SD config + keyframe, then changed config -> GOP cache must reset
  const cfgSd = makeBinaryPacket(PACKET_TYPE_CONFIG, true, 0, [0x00, 0x00, 0x00, 0x01, 0x40, 0x01]);
  const keySd = makeBinaryPacket(PACKET_TYPE_VIDEO, true, 1000, [0x00, 0x00, 0x00, 0x01, 0x26, 0xaa]);
  const cfgHd = makeBinaryPacket(PACKET_TYPE_CONFIG, true, 0, [0x00, 0x00, 0x00, 0x01, 0x40, 0x02]);
  upSd.emit('message', cfgSd, true);
  upSd.emit('message', keySd, true);
  assert.equal(mgr.streams.get('867934089103115:1:1').gopPackets.length, 1);
  upSd.emit('message', cfgHd, true);
  assert.equal(mgr.streams.get('867934089103115:1:1').gopPackets.length, 0);

  // 2. Viewer closes SD and immediately switches to HD -> idle SD sibling in graceTimer MUST close immediately
  vSd.emit('close', 1000);
  assert.ok(mgr.streams.has('867934089103115:1:1'), 'SD session should enter 2s grace timer');
  const vHd = new FakeWs();
  mgr.attachRawViewer({ imei: '867934089103115', channel: 1, streamType: 0, clientWs: vHd, userId: 'u1' });
  assert.equal(mgr.streams.has('867934089103115:1:1'), false, 'Idle SD sibling must be evicted immediately on HD switch');
  assert.equal(upSd.closed || upSd.terminated, true);

  // 3. Open HD -> sends SWITCH_BITRATE=0 once; MDVR 300 quirk sending VIDEO_MIME bitrate=1 must NOT spam extra SWITCH_BITRATE
  const upHd = upstreams[1];
  upHd.emit('open');
  const hdOpenCmds = upHd.sent.map((s) => JSON.parse(String(s.data)));
  assert.equal(hdOpenCmds.filter((c) => c.type === 'SWITCH_BITRATE' && c.data?.bitrate === 0).length, 1);
  const beforeCount = upHd.sent.length;
  upHd.emit('message', Buffer.from(JSON.stringify({ type: 'VIDEO_MIME', data: { data: 'hvc1.1.68080.L0', bitrate: 1 } })), false);
  assert.equal(upHd.sent.length, beforeCount, 'MDVR 300 hardcoded bitrate=1 VIDEO_MIME must not trigger redundant SWITCH_BITRATE');

  mgr.stopAll();
});
