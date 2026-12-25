import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api';
import type { FleetDevice } from '../../types';
import { parseVideoDimensionsFromAnnexB, type VideoDimensions } from './spsParser';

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

function bytesEqual(a: Uint8Array | null, b: Uint8Array | null): boolean {
  if (!a || !b || a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function buildCodecCandidates(rawCodec: string): string[] {
  const clean = String(rawCodec || '').trim();
  const low = clean.toLowerCase();
  // Abaikan string level 0 tidak valid dari MS06 (mis. "hvc1.1.68080.L0" pada MDVR 300) agar langsung memilih level 1080p
  const isInvalidZeroLevel = /\.l0(?:$|\.)/i.test(clean);
  const base = isInvalidZeroLevel ? '' : clean;
  if (low.startsWith('avc1') || low.startsWith('avc3') || low.includes('264')) {
    return Array.from(
      new Set([base, 'avc1.64002A', 'avc1.640028', 'avc1.4D4028', 'avc1.4D401F', 'avc1.42E01E'].filter(Boolean))
    );
  }
  // Prioritaskan HEVC Level 4.1 (L123 = 1920x1080@60, sesuai MDVR 300) & Level 5.0 (L150) sebelum L93 (max 720p)
  return Array.from(
    new Set(
      [
        base,
        'hev1.1.6.L123.B0',
        'hvc1.1.6.L123.B0',
        'hev1.1.6.L150.B0',
        'hvc1.1.6.L150.B0',
        'hev1.1.6.L120.B0',
        'hvc1.1.6.L120.B0',
        'hev1.1.6.L93.B0',
        'hvc1.1.6.L93.B0',
      ].filter(Boolean)
    )
  );
}

function hasEmbeddedParameterSet(payload: Uint8Array, isAvc: boolean): boolean {
  const limit = Math.min(payload.byteLength - 5, 96);
  for (let i = 0; i < limit; i += 1) {
    if (
      payload[i] === 0 &&
      payload[i + 1] === 0 &&
      ((payload[i + 2] === 0 && payload[i + 3] === 1) || payload[i + 2] === 1)
    ) {
      const nalByte = payload[i + 2] === 1 ? payload[i + 3] : payload[i + 4];
      if (isAvc) {
        if ((nalByte & 0x1f) === 7) return true; // H.264 SPS
      } else {
        const hevcType = (nalByte >> 1) & 0x3f;
        if (hevcType === 32 || hevcType === 33) return true; // HEVC VPS/SPS
      }
    }
  }
  return false;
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
    const canvas = canvasRef.current;
    if (canvas && canvas.width > 0 && canvas.height > 0) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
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
    let activeCodecRaw = '';
    let configureEpoch = 0;
    let spsDims: VideoDimensions | null = null;
    let configuredDimsKey = '';
    let configuringDimsKey = '';
    let autoHealedDimsKey = '';
    let preferSoftware = hardwareFallbackUsedRef.current;
    const pendingPackets: ArrayBuffer[] = [];

    cleanupRawResources();
    setStatus('connecting');
    setErrorCode(null);
    setConfirmedBitrate(null);
    setResolution('');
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

    const resetVideoDecoderForResolutionChange = () => {
      configureEpoch += 1;
      configured = false;
      configuring = false;
      configuredDimsKey = '';
      configuringDimsKey = '';
      gotFirstKeyRef.current = false;
      pendingPackets.length = 0;
      if (decoderRef.current) {
        try {
          if (decoderRef.current.state !== 'closed') {
            decoderRef.current.close();
          }
        } catch {}
        decoderRef.current = null;
      }
      const canvas = canvasRef.current;
      if (canvas && canvas.width > 0 && canvas.height > 0) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, canvas.width, canvas.height);
        }
      }
    };

    const drawVideoFrame = (frame: VideoFrame) => {
      try {
        if (cancelled) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const w = frame.displayWidth || frame.codedWidth;
        const h = frame.displayHeight || frame.codedHeight;

        // Safety net untuk Edge / D3D11 WebCodecs: bila decoder memotong frame ke default 1280x720
        // (codedWidth > displayWidth + 16), reconfigure sekali dengan dimensi coded aktual.
        if (frame.codedWidth > w + 16 || frame.codedHeight > h + 16) {
          const healW = spsDims?.width || frame.codedWidth;
          const healH =
            spsDims?.height || (frame.codedHeight === 1088 ? 1080 : frame.codedHeight);
          const healKey = `${healW}x${healH}`;
          if (autoHealedDimsKey !== healKey && healW > 0 && healH > 0) {
            autoHealedDimsKey = healKey;
            spsDims = {
              width: healW,
              height: healH,
              codec: /avc|264/i.test(activeCodecRaw) ? 'h264' : 'hevc',
            };
            void configureDecoderForCodec(activeCodecRaw || 'hev1.1.6.L123.B0', true);
            return;
          }
        }

        if (w > 0 && h > 0 && (canvas.width !== w || canvas.height !== h)) {
          canvas.width = w;
          canvas.height = h;
          setResolution(`${w}×${h}`);
        }
        const ctx = canvas.getContext('2d');
        if (ctx && w > 0 && h > 0) {
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.clearRect(0, 0, w, h);
          // Gunakan 5-arg drawImage agar seluruh VideoFrame tergambar penuh tanpa salah koordinat visibleRect vs displayWidth
          ctx.drawImage(frame, 0, 0, w, h);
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
        const nextCfg = new Uint8Array(payload);
        const preferredKind: 'hevc' | 'h264' | undefined = activeCodecRaw
          ? /avc|264/i.test(activeCodecRaw)
            ? 'h264'
            : 'hevc'
          : undefined;
        const parsedDims = parseVideoDimensionsFromAnnexB(nextCfg, preferredKind);
        const nextDimsKey = parsedDims ? `${parsedDims.width}x${parsedDims.height}` : '';
        const cfgChanged = Boolean(configPayloadRef.current && !bytesEqual(configPayloadRef.current, nextCfg));
        const dimsChanged = Boolean(nextDimsKey && nextDimsKey !== configuredDimsKey);
        configPayloadRef.current = nextCfg;
        if (parsedDims) {
          spsDims = parsedDims;
        }
        // Jika SPS/PPS/VPS atau dimensi video berubah di tengah stream (mis. MDVR baru berpindah SD <-> HD),
        // reset & reconfigure VideoDecoder dengan codedWidth/codedHeight aktual (wajib agar Edge tidak memotong 1080p ke 1280x720).
        if ((cfgChanged || dimsChanged) && (configured || configuring)) {
          void configureDecoderForCodec(activeCodecRaw || 'hev1.1.6.L123.B0', true);
        }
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
      const isAvcCodec = /avc|264/i.test(activeCodecRaw);
      if (isKey && configPayloadRef.current && !hasEmbeddedParameterSet(payload, isAvcCodec)) {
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

    const configureDecoderForCodec = async (rawCodec: string, forceReconfigure = false) => {
      if (cancelled) return;
      if (forceReconfigure) {
        resetVideoDecoderForResolutionChange();
      } else if (configured || configuring) {
        return;
      }
      const myEpoch = configureEpoch;
      configuring = true;
      configuringDimsKey = spsDims ? `${spsDims.width}x${spsDims.height}` : '';
      activeCodecRaw = rawCodec;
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

      if (cancelled || myEpoch !== configureEpoch) return;
      configuring = false;

      if (!chosenCodec) {
        switchToCompatFallback(
          'Browser belum mendukung dekoder HEVC native — beralih otomatis ke mode kompatibilitas...'
        );
        return;
      }

      const targetDims = spsDims;
      const targetDimsKey = targetDims ? `${targetDims.width}x${targetDims.height}` : '';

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
        const decConfig: VideoDecoderConfig = {
          codec: chosenCodec!,
          optimizeForLatency: true,
          hardwareAcceleration: hwMode,
        };
        if (targetDims) {
          decConfig.codedWidth = targetDims.width;
          decConfig.codedHeight = targetDims.height;
          decConfig.displayAspectWidth = targetDims.width;
          decConfig.displayAspectHeight = targetDims.height;
        }
        dec.configure(decConfig);
        decoderRef.current = dec;
        configured = true;
        configuredDimsKey = targetDimsKey;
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
            const prevIsAvc = activeCodecRaw ? /avc|264/i.test(activeCodecRaw) : null;
            const nextIsAvc = /avc|264/i.test(c);
            activeCodecRaw = c;
            setCodecStr(c);
            if (typeof msg?.data?.bitrate === 'number') {
              setConfirmedBitrate(msg.data.bitrate);
            }
            // Jangan buru-buru mengonfigurasi VideoDecoder sebelum SPS (PACKET_TYPE_CONFIG 0x01) tiba,
            // agar codedWidth/codedHeight aktual langsung dipakai (menghindari default 1280x720 di Edge).
            // Jika keluarga codec berubah di tengah stream (H.264 <-> H.265), langsung reconfigure.
            if ((configured || configuring) && prevIsAvc !== null && prevIsAvc !== nextIsAvc) {
              void configureDecoderForCodec(c, true);
            } else if (!configured && !configuring && spsDims) {
              void configureDecoderForCodec(c, false);
            }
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
          const preferredKind: 'hevc' | 'h264' | undefined = activeCodecRaw
            ? /avc|264/i.test(activeCodecRaw)
              ? 'h264'
              : 'hevc'
            : undefined;
          if (pktType === PACKET_TYPE_CONFIG) {
            const nextCfg = new Uint8Array(ev.data, HEADER_BYTES).slice();
            configPayloadRef.current = nextCfg;
            const parsedDims = parseVideoDimensionsFromAnnexB(nextCfg, preferredKind);
            if (parsedDims) {
              spsDims = parsedDims;
            }
            // Setelah 0x01 SPS tiba, segera konfigurasi decoder dengan dimensi SPS aktual
            const activeDimKey = configuredDimsKey || configuringDimsKey;
            if (!configuring) {
              void configureDecoderForCodec(activeCodecRaw || 'hev1.1.6.L123.B0', false);
            } else if (parsedDims && `${parsedDims.width}x${parsedDims.height}` !== activeDimKey) {
              void configureDecoderForCodec(activeCodecRaw || 'hev1.1.6.L123.B0', true);
            }
            return;
          }
          if (pendingPackets.length < 30) {
            pendingPackets.push(ev.data);
          }
          if (!configuring) {
            const payloadSlice = new Uint8Array(ev.data, HEADER_BYTES);
            const parsedFromKey = parseVideoDimensionsFromAnnexB(payloadSlice, preferredKind);
            if (parsedFromKey) {
              spsDims = parsedFromKey;
            }
            void configureDecoderForCodec(activeCodecRaw || 'hev1.1.6.L123.B0', false);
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
