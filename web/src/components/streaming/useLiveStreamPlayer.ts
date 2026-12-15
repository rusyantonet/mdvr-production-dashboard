import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import type { FleetDevice } from '../../types';

export type PlayerMode = 'raw' | 'compat';
export type StreamQuality = 'sub' | 'main';
export type StreamStatus = 'connecting' | 'live' | 'paused' | 'error';

const HIDDEN_TAB_PAUSE_MS = 30 * 1000; // Auto-pause bila tab tersembunyi > 30 detik
const PACKET_TYPE_CONFIG = 0x01;
const PACKET_TYPE_VIDEO = 0x02;
const PACKET_TYPE_AUDIO_CONFIG = 0x03;
const PACKET_TYPE_AUDIO = 0x04;
const HEADER_BYTES = 10;

const AAC_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
];

export function parseDeviceChannels(channelsStr?: string, channelCount?: number): number[] {
  const parsed = String(channelsStr || '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 16);
  if (parsed.length > 0) return Array.from(new Set(parsed)).sort((a, b) => a - b);
  const count = Math.max(1, Math.min(8, Number(channelCount) || 4));
  return Array.from({ length: count }, (_, i) => i + 1);
}

export function hasWebCodecsSupport(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { VideoDecoder?: unknown }).VideoDecoder === 'function' &&
    typeof (window as unknown as { EncodedVideoChunk?: unknown }).EncodedVideoChunk === 'function'
  );
}

export function hasAudioDecoderSupport(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { AudioDecoder?: unknown }).AudioDecoder === 'function' &&
    typeof (window as unknown as { EncodedAudioChunk?: unknown }).EncodedAudioChunk === 'function' &&
    typeof (window.AudioContext || (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext) ===
      'function'
  );
}

export function formatCodecBadge(codecStr: string | null): string {
  if (!codecStr) return 'MDVR';
  const low = codecStr.toLowerCase();
  if (low.startsWith('hvc1') || low.startsWith('hev1')) return 'H.265 / HEVC';
  if (low.startsWith('avc1') || low.startsWith('avc3')) return 'H.264 / AVC';
  return codecStr;
}

function parseAudioSpecificConfig(bytes: Uint8Array): { sampleRate: number; channels: number } {
  if (!bytes || bytes.byteLength < 2) {
    return { sampleRate: 8000, channels: 1 };
  }
  const b0 = bytes[0];
  const b1 = bytes[1];
  const srIdx = ((b0 & 0x07) << 1) | ((b1 & 0x80) >> 7);
  const sampleRate = AAC_SAMPLE_RATES[srIdx] || 8000;
  const chCfg = (b1 & 0x78) >> 3;
  const channels = chCfg >= 1 && chCfg <= 6 ? chCfg : 1;
  return { sampleRate, channels };
}

function buildCodecCandidates(rawCodec: string): string[] {
  const clean = String(rawCodec || '').trim();
  const low = clean.toLowerCase();
  if (low.startsWith('avc1') || low.startsWith('avc3') || low.includes('264')) {
    return Array.from(new Set([clean, 'avc1.42E01E', 'avc1.4D401F', 'avc1.640028'].filter(Boolean)));
  }
  return Array.from(
    new Set(
      [
        clean,
        'hev1.1.6.L93.B0',
        'hvc1.1.6.L93.B0',
        'hev1.1.6.L120.B0',
        'hvc1.1.6.L120.B0',
      ].filter(Boolean)
    )
  );
}

export interface UseLiveStreamPlayerOptions {
  device: FleetDevice | null;
  channel: number;
  quality: StreamQuality;
  audioEnabled: boolean;
  paused?: boolean;
  /** Mode hemat GPU/antrean frame saat menampilkan grid padat (3x3 / 4x4) */
  denseMode?: boolean;
  /** Aktifkan auto-pause bawaan saat tab tersembunyi > 30 detik (matikan bila dikelola parent) */
  autoPauseOnHidden?: boolean;
  onAutoPause?: (reason: string) => void;
  onTelemetry?: (stats: { fps: number; kbps: number; status: StreamStatus }) => void;
}

export function useLiveStreamPlayer({
  device,
  channel,
  quality,
  audioEnabled,
  paused = false,
  denseMode = false,
  autoPauseOnHidden = true,
  onAutoPause,
  onTelemetry,
}: UseLiveStreamPlayerOptions) {
  const deviceImei = device?.imei ?? null;
  const deviceOnline = Boolean(device?.online);
  const deviceAccOn = device?.accOn === true;
  const canStream = Boolean(deviceImei && deviceOnline && deviceAccOn);

  const [mode, setMode] = useState<PlayerMode>(() => (hasWebCodecsSupport() ? 'raw' : 'compat'));
  const [status, setStatus] = useState<StreamStatus>(paused ? 'paused' : 'connecting');
  const [statusMessage, setStatusMessage] = useState<string>('Menghubungkan ke kamera unit...');
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [confirmedBitrate, setConfirmedBitrate] = useState<number | null>(null);
  const [audioInfo, setAudioInfo] = useState<string>('');
  const [audioSuspended, setAudioSuspended] = useState<boolean>(false);
  const [viewers, setViewers] = useState<number>(1);
  const [codecStr, setCodecStr] = useState<string | null>(null);
  const [fps, setFps] = useState<number>(0);
  const [kbps, setKbps] = useState<number>(0);
  const [resolution, setResolution] = useState<string>('');
  const [reconnectSeq, setReconnectSeq] = useState<number>(0);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const compatImgRef = useRef<HTMLImageElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const decoderRef = useRef<VideoDecoder | null>(null);
  const audioDecoderRef = useRef<AudioDecoder | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const nextAudioTimeRef = useRef<number>(0);
  const audioMimeRef = useRef<string>('mp4a.40.2');
  const audioConfigPayloadRef = useRef<Uint8Array | null>(null);
  const audioEnabledRef = useRef<boolean>(audioEnabled);
  audioEnabledRef.current = audioEnabled;
  const denseModeRef = useRef<boolean>(denseMode);
  denseModeRef.current = denseMode;
  const onAutoPauseRef = useRef(onAutoPause);
  onAutoPauseRef.current = onAutoPause;
  const onTelemetryRef = useRef(onTelemetry);
  onTelemetryRef.current = onTelemetry;

  const configPayloadRef = useRef<Uint8Array | null>(null);
  const gotFirstKeyRef = useRef<boolean>(false);
  const framesWindowRef = useRef<number>(0);
  const bytesWindowRef = useRef<number>(0);
  const hiddenTimerRef = useRef<number | null>(null);
  const hardwareFallbackUsedRef = useRef<boolean>(false);

  const cleanupAudioResources = useCallback(() => {
    if (audioDecoderRef.current) {
      try {
        if (audioDecoderRef.current.state !== 'closed') {
          audioDecoderRef.current.close();
        }
      } catch {}
      audioDecoderRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {}
      audioCtxRef.current = null;
    }
    gainNodeRef.current = null;
    nextAudioTimeRef.current = 0;
    setAudioSuspended(false);
  }, []);

  const cleanupRawResources = useCallback(() => {
    if (wsRef.current) {
      try {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        wsRef.current.close(1000, 'client_cleanup');
      } catch {}
      wsRef.current = null;
    }
    if (decoderRef.current) {
      try {
        if (decoderRef.current.state !== 'closed') {
          decoderRef.current.close();
        }
      } catch {}
      decoderRef.current = null;
    }
    cleanupAudioResources();
    configPayloadRef.current = null;
    audioConfigPayloadRef.current = null;
    gotFirstKeyRef.current = false;
  }, [cleanupAudioResources]);

  const ensureAudioContext = useCallback(() => {
    if (typeof window === 'undefined') return null;
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return null;

    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const ctx = new AudioCtxCtor();
      const gain = ctx.createGain();
      // AudioContext hanya dibuat saat user mengaktifkan suara -> selalu mulai di volume penuh (1)
      gain.gain.value = 1;
      gain.connect(ctx.destination);
      audioCtxRef.current = ctx;
      gainNodeRef.current = gain;
      nextAudioTimeRef.current = 0;
    } else if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = 1;
    }
    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      ctx
        .resume()
        .then(() => setAudioSuspended(false))
        .catch(() => setAudioSuspended(true));
    } else {
      setAudioSuspended(false);
    }
    return ctx;
  }, []);

  // Reset metadata hanya saat ganti unit (IMEI)
  useEffect(() => {
    if (!deviceImei) return;
    setMode(hasWebCodecsSupport() ? 'raw' : 'compat');
    setConfirmedBitrate(null);
    setAudioInfo('');
    setAudioSuspended(false);
    setCodecStr(null);
    setFps(0);
    setKbps(0);
    setResolution('');
    setErrorCode(null);
    hardwareFallbackUsedRef.current = false;
  }, [deviceImei]);

  // Sinkronkan status paused dari prop parent
  useEffect(() => {
    if (paused) {
      setStatus('paused');
      setFps(0);
      setKbps(0);
    } else if (status === 'paused' && canStream) {
      setStatus('connecting');
    }
  }, [paused, canStream]);

  // Auto-pause bila tab disembunyikan > 30 detik (bila tidak dikelola parent)
  useEffect(() => {
    if (!deviceImei || !autoPauseOnHidden) return;
    const onVis = () => {
      if (document.hidden) {
        if (status === 'live' || status === 'connecting') {
          hiddenTimerRef.current = window.setTimeout(() => {
            setStatus('paused');
            onAutoPauseRef.current?.('Live stream dijeda otomatis karena tab tidak aktif (> 30 detik).');
          }, HIDDEN_TAB_PAUSE_MS);
        }
      } else if (hiddenTimerRef.current !== null) {
        window.clearTimeout(hiddenTimerRef.current);
        hiddenTimerRef.current = null;
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      if (hiddenTimerRef.current !== null) {
        window.clearTimeout(hiddenTimerRef.current);
        hiddenTimerRef.current = null;
      }
    };
  }, [deviceImei, autoPauseOnHidden, status]);

  // Hitung FPS & bitrate tiap 1 detik
  useEffect(() => {
    if (!deviceImei || status !== 'live' || mode !== 'raw') {
      onTelemetryRef.current?.({ fps: 0, kbps: 0, status });
      return;
    }
    const id = window.setInterval(() => {
      const nextFps = framesWindowRef.current;
      const nextKbps = Math.round((bytesWindowRef.current * 8) / 1000);
      framesWindowRef.current = 0;
      bytesWindowRef.current = 0;
      setFps(nextFps);
      setKbps(nextKbps);
      onTelemetryRef.current?.({ fps: nextFps, kbps: nextKbps, status: 'live' });
    }, 1000);
    return () => window.clearInterval(id);
  }, [deviceImei, status, mode]);

  // Jika ACC berubah menjadi OFF atau unit offline saat stream terbuka, hentikan stream seketika
  useEffect(() => {
    if (!deviceImei) return;
    if (!deviceOnline || !deviceAccOn) {
      cleanupRawResources();
      setStatus('error');
      setErrorCode(!deviceOnline ? 'OFFLINE' : 'ACC_OFF');
      setStatusMessage(
        !deviceOnline
          ? 'Unit sedang offline — live stream dihentikan otomatis.'
          : 'Status ACC unit OFF — live kamera hanya tersedia saat ACC ON.'
      );
      setFps(0);
      setKbps(0);
    }
  }, [deviceImei, deviceOnline, deviceAccOn, cleanupRawResources]);

  // Sinkronkan toggle audio secara live ke BFF (SWITCH_AUDIO 1/0) & lazy AudioContext (hemat slot saat 16 grid)
  useEffect(() => {
    if (audioEnabled) {
      ensureAudioContext();
      if (gainNodeRef.current) {
        gainNodeRef.current.gain.value = 1;
      }
    } else {
      // Lepas AudioContext & AudioDecoder saat mute agar 16-grid tidak menghabiskan limit AudioContext browser
      cleanupAudioResources();
    }

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({ type: 'SET_AUDIO', enabled: audioEnabled }));
      } catch {}
    }
  }, [audioEnabled, ensureAudioContext, cleanupAudioResources]);

  // Koneksi utama mode RAW (Zero-Transcode WebCodecs over BFF WebSocket)
  useEffect(() => {
    if (!deviceImei || !canStream || paused || status === 'paused' || mode !== 'raw') {
      cleanupRawResources();
      return;
    }

    let cancelled = false;
    let configured = false;
    let configuring = false;
    let preferSoftware = hardwareFallbackUsedRef.current;
    const pendingPackets: ArrayBuffer[] = [];

    cleanupRawResources();
    setStatus('connecting');
    setErrorCode(null);
    setStatusMessage('Menghubungkan ke kamera unit...');
    setFps(0);
    setKbps(0);

    const switchToCompatFallback = (reason: string) => {
      if (cancelled) return;
      cleanupRawResources();
      setStatusMessage(reason);
      setMode('compat');
      setStatus('connecting');
    };

    const drawVideoFrame = (frame: VideoFrame) => {
      try {
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const w = frame.displayWidth || frame.codedWidth;
        const h = frame.displayHeight || frame.codedHeight;
        if (w > 0 && h > 0 && (canvas.width !== w || canvas.height !== h)) {
          canvas.width = w;
          canvas.height = h;
          setResolution(`${w}×${h}`);
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
        }
        framesWindowRef.current += 1;
        setStatus((prev) => (prev === 'live' ? prev : 'live'));
      } finally {
        frame.close();
      }
    };

    const playDecodedAudioData = (audioData: AudioData) => {
      try {
        if (cancelled || !audioEnabledRef.current) return;
        const ctx = ensureAudioContext();
        const gain = gainNodeRef.current;
        if (!ctx || !gain) return;
        if (ctx.state === 'suspended') {
          setAudioSuspended(true);
          return;
        }
        setAudioSuspended(false);

        const numCh = Math.max(1, audioData.numberOfChannels || 1);
        const numFrames = audioData.numberOfFrames;
        const sr = audioData.sampleRate || 8000;
        if (numFrames <= 0) return;

        const audioBuf = ctx.createBuffer(numCh, numFrames, sr);
        const fmt = audioData.format || 'f32-planar';

        if (fmt === 'f32-planar') {
          for (let ch = 0; ch < numCh; ch++) {
            audioData.copyTo(audioBuf.getChannelData(ch), { planeIndex: ch, format: 'f32-planar' });
          }
        } else if (fmt === 'f32') {
          const interleaved = new Float32Array(numFrames * numCh);
          audioData.copyTo(interleaved, { planeIndex: 0, format: 'f32' });
          for (let ch = 0; ch < numCh; ch++) {
            const dst = audioBuf.getChannelData(ch);
            for (let i = 0; i < numFrames; i++) {
              dst[i] = interleaved[i * numCh + ch];
            }
          }
        } else if (fmt === 's16-planar') {
          const tmp = new Int16Array(numFrames);
          for (let ch = 0; ch < numCh; ch++) {
            audioData.copyTo(tmp, { planeIndex: ch, format: 's16-planar' });
            const dst = audioBuf.getChannelData(ch);
            for (let i = 0; i < numFrames; i++) dst[i] = tmp[i] / 32768;
          }
        } else {
          for (let ch = 0; ch < numCh; ch++) {
            audioData.copyTo(audioBuf.getChannelData(ch), { planeIndex: ch, format: 'f32-planar' });
          }
        }

        const src = ctx.createBufferSource();
        src.buffer = audioBuf;
        src.connect(gain);

        const now = ctx.currentTime;
        if (nextAudioTimeRef.current < now + 0.02 || nextAudioTimeRef.current > now + 0.45) {
          nextAudioTimeRef.current = now + 0.06;
        }
        src.start(nextAudioTimeRef.current);
        nextAudioTimeRef.current += audioBuf.duration;
      } catch {
        // Abaikan error sementara pada 1 frame audio
      } finally {
        audioData.close();
      }
    };

    const configureAudioDecoder = (ascBytes: Uint8Array) => {
      audioConfigPayloadRef.current = new Uint8Array(ascBytes);
      if (cancelled || !audioEnabledRef.current || !hasAudioDecoderSupport()) return;
      const { sampleRate, channels: numCh } = parseAudioSpecificConfig(ascBytes);
      const codec = audioMimeRef.current || 'mp4a.40.2';
      setAudioInfo(`AAC ${(sampleRate / 1000).toFixed(sampleRate % 1000 === 0 ? 0 : 1)}kHz`);

      if (audioDecoderRef.current) {
        try {
          if (audioDecoderRef.current.state !== 'closed') {
            audioDecoderRef.current.close();
          }
        } catch {}
        audioDecoderRef.current = null;
      }

      try {
        const aDec = new AudioDecoder({
          output: playDecodedAudioData,
          error: () => {
            audioDecoderRef.current = null;
          },
        });
        aDec.configure({
          codec,
          sampleRate,
          numberOfChannels: numCh,
          description: ascBytes,
        });
        audioDecoderRef.current = aDec;
      } catch {
        audioDecoderRef.current = null;
      }
    };

    const feedBinaryPacket = (buf: ArrayBuffer) => {
      if (buf.byteLength <= HEADER_BYTES) return;
      bytesWindowRef.current += buf.byteLength;
      const view = new DataView(buf);
      const packetType = view.getUint8(0);
      const isKey = view.getUint8(1) === 1;
      const tsUs = Number(view.getBigUint64(2, false));
      const payload = new Uint8Array(buf, HEADER_BYTES);

      if (packetType === PACKET_TYPE_AUDIO_CONFIG) {
        configureAudioDecoder(new Uint8Array(payload));
        return;
      }

      if (packetType === PACKET_TYPE_AUDIO) {
        if (!audioEnabledRef.current) return;
        if (!audioDecoderRef.current) {
          // Gunakan AudioSpecificConfig terakhir, atau fallback standar MS06 AAC-LC 8kHz mono (0x15 0x88)
          configureAudioDecoder(audioConfigPayloadRef.current || new Uint8Array([0x15, 0x88]));
        }
        const aDec = audioDecoderRef.current;
        if (!aDec || aDec.state !== 'configured' || aDec.decodeQueueSize > 12) return;
        try {
          aDec.decode(
            new EncodedAudioChunk({
              type: 'key',
              timestamp: Number.isFinite(tsUs) ? tsUs : performance.now() * 1000,
              data: payload,
            })
          );
        } catch {}
        return;
      }

      if (packetType === PACKET_TYPE_CONFIG) {
        configPayloadRef.current = new Uint8Array(payload);
        return;
      }

      if (packetType !== PACKET_TYPE_VIDEO) return;
      const dec = decoderRef.current;
      if (!dec || dec.state !== 'configured') return;

      if (!gotFirstKeyRef.current) {
        if (!isKey) return;
        gotFirstKeyRef.current = true;
      }

      // Drop delta frame agresif pada grid padat (3x3 / 4x4) agar tetap smooth & low-latency
      const maxQueue = denseModeRef.current ? 3 : 8;
      if (!isKey && dec.decodeQueueSize > maxQueue) return;

      let chunkData: Uint8Array = payload;
      if (isKey && configPayloadRef.current) {
        const cfg = configPayloadRef.current;
        const combined = new Uint8Array(cfg.byteLength + payload.byteLength);
        combined.set(cfg, 0);
        combined.set(payload, cfg.byteLength);
        chunkData = combined;
      }

      try {
        dec.decode(
          new EncodedVideoChunk({
            type: isKey ? 'key' : 'delta',
            timestamp: Number.isFinite(tsUs) ? tsUs : performance.now() * 1000,
            data: chunkData,
          })
        );
      } catch {
        switchToCompatFallback('Mengalihkan ke mode kompatibilitas browser...');
      }
    };

    const configureDecoderForCodec = async (rawCodec: string) => {
      if (configured || configuring || cancelled) return;
      configuring = true;
      const candidates = buildCodecCandidates(rawCodec);
      let chosenCodec: string | null = null;

      for (const c of candidates) {
        try {
          const support = await VideoDecoder.isConfigSupported({
            codec: c,
            optimizeForLatency: true,
          });
          if (support?.supported) {
            chosenCodec = c;
            break;
          }
        } catch {}
      }

      configuring = false;
      if (cancelled) return;

      if (!chosenCodec) {
        switchToCompatFallback(
          'Browser belum mendukung dekoder HEVC native — beralih otomatis ke mode kompatibilitas...'
        );
        return;
      }

      const tryConfigure = (hwMode: HardwareAcceleration) => {
        const dec = new VideoDecoder({
          output: drawVideoFrame,
          error: () => {
            // Pada grid 16 kamera, slot hardware decoder GPU bisa penuh: coba fallback software WebCodecs dulu
            if (!preferSoftware && hwMode === 'prefer-hardware' && !cancelled) {
              preferSoftware = true;
              hardwareFallbackUsedRef.current = true;
              configured = false;
              gotFirstKeyRef.current = false;
              try {
                if (decoderRef.current && decoderRef.current.state !== 'closed') {
                  decoderRef.current.close();
                }
              } catch {}
              decoderRef.current = null;
              try {
                tryConfigure('no-preference');
                return;
              } catch {}
            }
            switchToCompatFallback('Beralih otomatis ke mode kompatibilitas browser...');
          },
        });
        dec.configure({
          codec: chosenCodec!,
          optimizeForLatency: true,
          hardwareAcceleration: hwMode,
        });
        decoderRef.current = dec;
        configured = true;
        for (const pkt of pendingPackets.splice(0)) {
          feedBinaryPacket(pkt);
        }
      };

      try {
        tryConfigure(preferSoftware ? 'no-preference' : 'prefer-hardware');
      } catch {
        if (!preferSoftware) {
          preferSoftware = true;
          hardwareFallbackUsedRef.current = true;
          try {
            tryConfigure('no-preference');
            return;
          } catch {}
        }
        switchToCompatFallback('Beralih otomatis ke mode kompatibilitas browser...');
      }
    };

    const wsUrl = api.getLiveStreamWsUrl({
      imei: deviceImei,
      channel,
      stream: quality,
      audio: audioEnabledRef.current,
    });
    if (audioEnabledRef.current) {
      ensureAudioContext();
    }
    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    const pingId = window.setInterval(() => {
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'PING' }));
        } catch {}
      }
    }, 15000);

    ws.onopen = () => {
      if (cancelled) return;
      setStatusMessage('Menunggu frame pertama dari MDVR...');
      // Pastikan status audio terbaru tersinkronisasi jika user mengklik unmute saat WS masih CONNECTING
      if (audioEnabledRef.current) {
        try {
          ws.send(JSON.stringify({ type: 'SET_AUDIO', enabled: true }));
        } catch {}
      }
    };

    ws.onmessage = (ev) => {
      if (cancelled) return;
      if (typeof ev.data === 'string') {
        try {
          const msg = JSON.parse(ev.data);
          if (msg?.type === 'AUDIO_MIME' && msg?.data?.data) {
            audioMimeRef.current = String(msg.data.data);
          } else if (msg?.type === 'VIDEO_MIME' && msg?.data?.data) {
            const c = String(msg.data.data);
            setCodecStr(c);
            if (typeof msg?.data?.bitrate === 'number') {
              setConfirmedBitrate(msg.data.bitrate);
              gotFirstKeyRef.current = false;
            }
            void configureDecoderForCodec(c);
          } else if (msg?.type === 'STREAM_STATUS' || msg?.type === 'VIEWER_COUNT') {
            if (typeof msg.viewers === 'number') setViewers(msg.viewers);
          } else if (msg?.type === 'STREAM_ERROR' || msg?.type === 'STREAM_CLOSED') {
            setStatus('error');
            setErrorCode(msg.code || 'STREAM_ERROR');
            setStatusMessage(msg.message || 'Stream kamera terputus.');
          }
        } catch {}
        return;
      }

      if (ev.data instanceof ArrayBuffer) {
        const view = new DataView(ev.data);
        const pktType = ev.data.byteLength > HEADER_BYTES ? view.getUint8(0) : 0;
        if (pktType === PACKET_TYPE_AUDIO_CONFIG || pktType === PACKET_TYPE_AUDIO) {
          feedBinaryPacket(ev.data);
          return;
        }
        if (!configured) {
          if (pktType === PACKET_TYPE_CONFIG) {
            configPayloadRef.current = new Uint8Array(ev.data, HEADER_BYTES).slice();
          } else if (pendingPackets.length < 30) {
            pendingPackets.push(ev.data);
          }
          if (!configuring && !codecStr) {
            void configureDecoderForCodec('hvc1.1.6.L93.B0');
          }
          return;
        }
        feedBinaryPacket(ev.data);
      }
    };

    ws.onerror = () => {
      if (cancelled) return;
      setStatus('error');
      setErrorCode('WS_ERROR');
      setStatusMessage('Gagal terhubung ke server live streaming. Coba muat ulang.');
    };

    ws.onclose = (ev) => {
      if (cancelled) return;
      if (ev.code !== 1000) {
        setStatus((prev) => {
          if (prev === 'error' || prev === 'paused') return prev;
          setErrorCode('WS_CLOSED');
          setStatusMessage('Koneksi live streaming terputus.');
          return 'error';
        });
      }
    };

    return () => {
      cancelled = true;
      window.clearInterval(pingId);
      cleanupRawResources();
    };
  }, [
    deviceImei,
    canStream,
    channel,
    quality,
    mode,
    paused,
    reconnectSeq,
    status === 'paused',
    cleanupRawResources,
    ensureAudioContext,
  ]);

  const compatUrl = useMemo(() => {
    if (!deviceImei || !canStream || mode !== 'compat' || paused || status === 'paused') return '';
    return api.getLiveStreamMjpegUrl({
      imei: deviceImei,
      channel,
      stream: quality,
      nonce: reconnectSeq,
    });
  }, [deviceImei, canStream, mode, paused, status === 'paused', channel, quality, reconnectSeq]);

  const reconnect = useCallback(() => {
    if (!canStream) return;
    setErrorCode(null);
    setStatus('connecting');
    setReconnectSeq((n) => n + 1);
  }, [canStream]);

  const switchToCompat = useCallback(() => {
    setMode('compat');
    setErrorCode(null);
    setStatus('connecting');
    setReconnectSeq((n) => n + 1);
  }, []);

  const markCompatLoaded = useCallback(() => {
    setStatus('live');
    setErrorCode(null);
  }, []);

  const markCompatError = useCallback(() => {
    setStatus('error');
    setErrorCode('COMPAT_ERROR');
    setStatusMessage('Gagal memuat mode kompatibilitas (slot FFmpeg penuh atau unit tidak merespons).');
  }, []);

  const takeSnapshot = useCallback(
    (trackerName: string) => {
      const safeName = String(trackerName || deviceImei || 'unit').replace(/[^a-zA-Z0-9_-]/g, '_');
      const filename = `minesafedrive-live-${safeName}-CH${channel}-${Date.now()}.png`;
      if (mode === 'raw' && canvasRef.current && canvasRef.current.width > 0) {
        const a = document.createElement('a');
        a.href = canvasRef.current.toDataURL('image/png');
        a.download = filename;
        a.click();
        return true;
      }
      if (mode === 'compat' && compatImgRef.current && compatImgRef.current.naturalWidth > 0) {
        const tmp = document.createElement('canvas');
        tmp.width = compatImgRef.current.naturalWidth;
        tmp.height = compatImgRef.current.naturalHeight;
        const ctx = tmp.getContext('2d');
        if (ctx) {
          ctx.drawImage(compatImgRef.current, 0, 0);
          const a = document.createElement('a');
          a.href = tmp.toDataURL('image/png');
          a.download = filename;
          a.click();
          return true;
        }
      }
      return false;
    },
    [deviceImei, channel, mode]
  );

  return {
    canStream,
    mode,
    status,
    setStatus,
    statusMessage,
    errorCode,
    confirmedBitrate,
    audioInfo,
    audioSuspended,
    viewers,
    codecStr,
    fps,
    kbps,
    resolution,
    compatUrl,
    canvasRef,
    compatImgRef,
    ensureAudioContext,
    reconnect,
    switchToCompat,
    markCompatLoaded,
    markCompatError,
    takeSnapshot,
  };
}
