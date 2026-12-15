import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Camera,
  Clock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { FleetDevice } from '../types';
import { formatNetworkType } from '../utils/format';
import { AppLoader } from './AppLoader';
import { SignalBars } from './SignalBars';

interface LiveVideoModalProps {
  device: FleetDevice | null;
  initialChannel?: number;
  onClose: () => void;
}

type PlayerMode = 'raw' | 'compat';
type StreamQuality = 'sub' | 'main';
type StreamStatus = 'connecting' | 'live' | 'paused' | 'error';

const SESSION_LIMIT_SEC = 5 * 60; // 5 menit anti-bocor kuota SIM GSM
const HIDDEN_TAB_PAUSE_MS = 30 * 1000; // Auto-pause bila tab tersembunyi > 30 detik
const PACKET_TYPE_CONFIG = 0x01;
const PACKET_TYPE_VIDEO = 0x02;
const PACKET_TYPE_AUDIO_CONFIG = 0x03;
const PACKET_TYPE_AUDIO = 0x04;
const HEADER_BYTES = 10;

const AAC_SAMPLE_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350,
];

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

function hasAudioDecoderSupport(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { AudioDecoder?: unknown }).AudioDecoder === 'function' &&
    typeof (window as unknown as { EncodedAudioChunk?: unknown }).EncodedAudioChunk === 'function' &&
    typeof (window.AudioContext || (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext) ===
      'function'
  );
}

function hasWebCodecsSupport(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { VideoDecoder?: unknown }).VideoDecoder === 'function' &&
    typeof (window as unknown as { EncodedVideoChunk?: unknown }).EncodedVideoChunk === 'function'
  );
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

function formatCodecBadge(codecStr: string | null): string {
  if (!codecStr) return 'MDVR';
  const low = codecStr.toLowerCase();
  if (low.startsWith('hvc1') || low.startsWith('hev1')) return 'H.265 / HEVC';
  if (low.startsWith('avc1') || low.startsWith('avc3')) return 'H.264 / AVC';
  return codecStr;
}

function formatCountdown(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function parseChannels(device: FleetDevice | null): number[] {
  if (!device) return [1];
  const parsed = String(device.channels || '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= 16);
  if (parsed.length > 0) return Array.from(new Set(parsed)).sort((a, b) => a - b);
  const count = Math.max(1, Math.min(8, Number(device.channelCount) || 4));
  return Array.from({ length: count }, (_, i) => i + 1);
}

export function LiveVideoModal({ device, initialChannel = 1, onClose }: LiveVideoModalProps) {
  const channels = useMemo(() => parseChannels(device), [device]);
  const [channel, setChannel] = useState<number>(initialChannel);
  const [quality, setQuality] = useState<StreamQuality>('sub');
  const [confirmedBitrate, setConfirmedBitrate] = useState<number | null>(null);
  const [audioEnabled, setAudioEnabled] = useState<boolean>(true);
  const [audioInfo, setAudioInfo] = useState<string>('');
  const [audioSuspended, setAudioSuspended] = useState<boolean>(false);
  const [mode, setMode] = useState<PlayerMode>(() => (hasWebCodecsSupport() ? 'raw' : 'compat'));
  const [status, setStatus] = useState<StreamStatus>('connecting');
  const [statusMessage, setStatusMessage] = useState<string>('Menghubungkan ke kamera unit...');
  const [pausedReason, setPausedReason] = useState<string | null>(null);
  const [viewers, setViewers] = useState<number>(1);
  const [codecStr, setCodecStr] = useState<string | null>(null);
  const [fps, setFps] = useState<number>(0);
  const [kbps, setKbps] = useState<number>(0);
  const [resolution, setResolution] = useState<string>('');
  const [remainingSec, setRemainingSec] = useState<number>(SESSION_LIMIT_SEC);
  const [reconnectSeq, setReconnectSeq] = useState<number>(0);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const compatImgRef = useRef<HTMLImageElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const decoderRef = useRef<VideoDecoder | null>(null);
  const audioDecoderRef = useRef<AudioDecoder | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const nextAudioTimeRef = useRef<number>(0);
  const audioMimeRef = useRef<string>('mp4a.40.2');
  const audioEnabledRef = useRef<boolean>(audioEnabled);
  audioEnabledRef.current = audioEnabled;
  const configPayloadRef = useRef<Uint8Array | null>(null);
  const gotFirstKeyRef = useRef<boolean>(false);
  const framesWindowRef = useRef<number>(0);
  const bytesWindowRef = useRef<number>(0);
  const hiddenTimerRef = useRef<number | null>(null);

  // Reset saat pindah unit
  useEffect(() => {
    if (!device) return;
    setChannel(channels.includes(initialChannel) ? initialChannel : channels[0] || 1);
    setQuality('sub');
    setConfirmedBitrate(null);
    setAudioEnabled(true);
    setAudioInfo('');
    setAudioSuspended(false);
    setMode(hasWebCodecsSupport() ? 'raw' : 'compat');
    setStatus('connecting');
    setPausedReason(null);
    setRemainingSec(SESSION_LIMIT_SEC);
    setCodecStr(null);
    setFps(0);
    setKbps(0);
    setResolution('');
  }, [device?.imei, initialChannel, channels]);

  // Tutup dengan tombol Escape
  useEffect(() => {
    if (!device) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [device, onClose]);

  // Pantau status fullscreen
  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Countdown watchdog 5 menit anti-bocor kuota GSM
  useEffect(() => {
    if (!device || status === 'paused' || status === 'error') return;
    const id = window.setInterval(() => {
      setRemainingSec((prev) => {
        if (prev <= 1) {
          setStatus('paused');
          setPausedReason(
            'Live stream dijeda otomatis setelah 5 menit untuk menghemat kuota SIM unit.'
          );
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [device, status]);

  // Auto-pause bila tab disembunyikan > 30 detik (hemat kuota GSM)
  useEffect(() => {
    if (!device) return;
    const onVis = () => {
      if (document.hidden) {
        if (status === 'live' || status === 'connecting') {
          hiddenTimerRef.current = window.setTimeout(() => {
            setStatus('paused');
            setPausedReason('Live stream dijeda otomatis karena tab tidak aktif (> 30 detik).');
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
  }, [device, status]);

  // Hitung FPS & bitrate tiap 1 detik
  useEffect(() => {
    if (!device || status !== 'live' || mode !== 'raw') return;
    const id = window.setInterval(() => {
      setFps(framesWindowRef.current);
      setKbps(Math.round((bytesWindowRef.current * 8) / 1000));
      framesWindowRef.current = 0;
      bytesWindowRef.current = 0;
    }, 1000);
    return () => window.clearInterval(id);
  }, [device, status, mode]);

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
      gain.gain.value = audioEnabledRef.current ? 1 : 0;
      gain.connect(ctx.destination);
      audioCtxRef.current = ctx;
      gainNodeRef.current = gain;
      nextAudioTimeRef.current = 0;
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

  // Sinkronkan toggle audio secara live ke BFF (SWITCH_AUDIO 1/0) & GainNode tanpa reconnect video
  useEffect(() => {
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = audioEnabled ? 1 : 0;
    }
    if (audioEnabled && audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current
        .resume()
        .then(() => setAudioSuspended(false))
        .catch(() => setAudioSuspended(true));
    }
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      try {
        wsRef.current.send(JSON.stringify({ type: 'SET_AUDIO', enabled: audioEnabled }));
      } catch {}
    }
  }, [audioEnabled]);

  const canStream = Boolean(device && device.online && device.accOn === true);

  // Jika ACC berubah menjadi OFF atau unit menjadi offline saat modal terbuka, hentikan stream seketika
  useEffect(() => {
    if (!device) return;
    if (!device.online || device.accOn !== true) {
      cleanupRawResources();
      setStatus('error');
      setStatusMessage(
        !device.online
          ? 'Unit sedang offline — live stream dihentikan otomatis.'
          : 'Status ACC unit OFF — live kamera hanya tersedia saat ACC ON.'
      );
    }
  }, [device?.imei, device?.online, device?.accOn, cleanupRawResources]);

  // Koneksi utama mode RAW (Zero-Transcode WebCodecs over BFF WebSocket)
  useEffect(() => {
    if (!device || !canStream || status === 'paused' || mode !== 'raw') {
      cleanupRawResources();
      return;
    }

    let cancelled = false;
    let configured = false;
    let configuring = false;
    const pendingPackets: ArrayBuffer[] = [];

    cleanupRawResources();
    setStatus('connecting');
    setStatusMessage('Menghubungkan ke kamera unit (Zero-Transcode)...');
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
          // Fallback: coba copy langsung sebagai f32-planar bila didukung browser
          for (let ch = 0; ch < numCh; ch++) {
            audioData.copyTo(audioBuf.getChannelData(ch), { planeIndex: ch, format: 'f32-planar' });
          }
        }

        const src = ctx.createBufferSource();
        src.buffer = audioBuf;
        src.connect(gain);

        const now = ctx.currentTime;
        // Clamp jadwal audio ke jendela jitter rendah [40ms .. 350ms] agar sinkron dengan live video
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
      if (cancelled || !hasAudioDecoderSupport()) return;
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

      // Drop non-key frame jika antrean decode menumpuk agar latensi tetap ~1 detik
      if (!isKey && dec.decodeQueueSize > 8) return;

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

      try {
        const dec = new VideoDecoder({
          output: drawVideoFrame,
          error: () => {
            switchToCompatFallback('Beralih otomatis ke mode kompatibilitas browser...');
          },
        });
        dec.configure({
          codec: chosenCodec,
          optimizeForLatency: true,
          hardwareAcceleration: 'prefer-hardware',
        });
        decoderRef.current = dec;
        configured = true;
        for (const pkt of pendingPackets.splice(0)) {
          feedBinaryPacket(pkt);
        }
      } catch {
        switchToCompatFallback('Beralih otomatis ke mode kompatibilitas browser...');
      }
    };

    const wsUrl = api.getLiveStreamWsUrl({
      imei: device.imei,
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
            setStatusMessage(msg.message || 'Stream kamera terputus.');
          }
        } catch {}
        return;
      }

      if (ev.data instanceof ArrayBuffer) {
        const view = new DataView(ev.data);
        const pktType = ev.data.byteLength > HEADER_BYTES ? view.getUint8(0) : 0;
        // Paket audio (0x03/0x04) dapat langsung diproses bahkan sebelum VideoDecoder selesai init
        if (pktType === PACKET_TYPE_AUDIO_CONFIG || pktType === PACKET_TYPE_AUDIO) {
          feedBinaryPacket(ev.data);
          return;
        }
        if (!configured) {
          // Simpan paket video awal (termasuk config 0x01 + keyframe) sambil menunggu VideoDecoder siap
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
      setStatusMessage('Gagal terhubung ke server live streaming. Coba muat ulang.');
    };

    ws.onclose = (ev) => {
      if (cancelled) return;
      if (ev.code !== 1000) {
        setStatus((prev) => {
          if (prev === 'error' || prev === 'paused') return prev;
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
    device?.imei,
    canStream,
    channel,
    quality,
    mode,
    reconnectSeq,
    status === 'paused',
    cleanupRawResources,
    ensureAudioContext,
  ]);

  const compatUrl = useMemo(() => {
    if (!device || !canStream || mode !== 'compat' || status === 'paused') return '';
    return api.getLiveStreamMjpegUrl({
      imei: device.imei,
      channel,
      stream: quality,
      nonce: reconnectSeq,
    });
  }, [device, canStream, mode, status === 'paused', channel, quality, reconnectSeq]);

  if (!device) return null;

  const handleResume = () => {
    setPausedReason(null);
    setRemainingSec(SESSION_LIMIT_SEC);
    setStatus('connecting');
    setReconnectSeq((n) => n + 1);
  };

  const handlePause = () => {
    setStatus('paused');
    setPausedReason('Live stream dijeda oleh operator (kuota SIM dihentikan).');
  };

  const handleExtend = () => {
    setRemainingSec(SESSION_LIMIT_SEC);
  };

  const handleSnapshot = () => {
    const filename = `minesafedrive-live-${device.trackerName.replace(/[^a-zA-Z0-9_-]/g, '_')}-CH${channel}-${Date.now()}.png`;
    if (mode === 'raw' && canvasRef.current && canvasRef.current.width > 0) {
      const a = document.createElement('a');
      a.href = canvasRef.current.toDataURL('image/png');
      a.download = filename;
      a.click();
      return;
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
      }
    }
  };

  const handleToggleFullscreen = () => {
    if (!stageRef.current) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      stageRef.current.requestFullscreen().catch(() => {});
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-5 bg-slate-950/75 backdrop-blur-xs">
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />

      <div
        ref={stageRef}
        className="relative z-10 w-full max-w-4xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase bg-rose-600 text-white">
                <span
                  className={`w-1.5 h-1.5 rounded-full bg-white ${
                    status === 'live' ? 'animate-pulse' : ''
                  }`}
                />
                {status === 'live' ? 'LIVE' : status === 'paused' ? 'PAUSED' : 'CONNECTING'}
              </span>
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white truncate">
                {device.trackerName} · CH{channel}
              </h3>
              {device.primaryOwner && (
                <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-sky-500/12 text-sky-600 dark:text-sky-300 border border-sky-500/20">
                  {device.primaryOwner}
                </span>
              )}
            </div>
            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex items-center gap-2.5 flex-wrap mt-0.5">
              <span>IMEI {device.imei}</span>
              <span>·</span>
              <span>{device.speedKmh} km/h</span>
              <span>·</span>
              <span className="inline-flex items-center gap-1.5">
                {formatNetworkType(device.networkType)}
                <SignalBars signal={device.gsmSignal} showValue={false} />
              </span>
            </div>
          </div>

          <button
            onClick={onClose}
            title="Tutup & hentikan live stream (Esc)"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Control Toolbar: Channel, Kualitas (SD Hemat Kuota / HD), Watchdog Timer */}
        <div className="px-4 sm:px-5 py-2.5 bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            {/* Channel pills */}
            <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 p-0.5 border border-slate-300/70 dark:border-slate-800">
              {channels.map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => {
                    setChannel(ch);
                    setPausedReason(null);
                    setRemainingSec(SESSION_LIMIT_SEC);
                    setStatus('connecting');
                    setReconnectSeq((n) => n + 1);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                    channel === ch
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  CH{ch}
                </button>
              ))}
            </div>

            {/* Stream Quality (Default Sub-Stream Hemat Kuota) */}
            <div className="inline-flex items-center gap-1 rounded-xl bg-slate-200/70 dark:bg-slate-900 p-0.5 border border-slate-300/70 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setQuality('sub');
                  setStatus('connecting');
                  setReconnectSeq((n) => n + 1);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  quality === 'sub'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
                title="Sub-Stream bitrate rendah (hemat ~75% kuota SIM)"
              >
                SD · Hemat Kuota
              </button>
              <button
                type="button"
                onClick={() => {
                  setQuality('main');
                  setStatus('connecting');
                  setReconnectSeq((n) => n + 1);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                  quality === 'main'
                    ? 'bg-amber-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
                title="Main-Stream resolusi tinggi (konsumsi kuota lebih besar)"
              >
                HD
              </button>
            </div>
          </div>

          {/* Anti-Bocor Kuota Watchdog & Actions */}
          <div className="flex items-center gap-2 flex-wrap">
            <div
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold border tabular-nums ${
                remainingSec <= 30 && status !== 'paused'
                  ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/40 animate-pulse'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
              }`}
              title="Auto-stop otomatis untuk mencegah kebocoran kuota SIM GSM"
            >
              <Clock className="w-3.5 h-3.5 text-sky-500" />
              <span>{formatCountdown(remainingSec)}</span>
              {remainingSec <= 60 && status !== 'paused' && (
                <button
                  type="button"
                  onClick={handleExtend}
                  className="ml-1 px-1.5 py-0.5 rounded bg-sky-600 text-white font-sans text-[10px] hover:bg-sky-500 cursor-pointer"
                >
                  +5m
                </button>
              )}
            </div>

            {mode === 'raw' && (
              <button
                type="button"
                onClick={() => {
                  if (audioSuspended) {
                    ensureAudioContext();
                    setAudioEnabled(true);
                  } else {
                    if (!audioEnabled) ensureAudioContext();
                    setAudioEnabled((prev) => !prev);
                  }
                }}
                title={
                  audioSuspended
                    ? 'Klik untuk mengaktifkan suara (diblokir autoplay browser)'
                    : audioEnabled
                      ? 'Bisukan suara (juga menghentikan audio MDVR bila semua viewer mute)'
                      : 'Aktifkan suara live kabin'
                }
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition cursor-pointer ${
                  audioEnabled && !audioSuspended
                    ? 'bg-sky-500/15 text-sky-600 dark:text-sky-300 border-sky-500/35'
                    : audioSuspended
                      ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300 border-amber-500/40 animate-pulse'
                      : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700'
                }`}
              >
                {audioEnabled && !audioSuspended ? (
                  <Volume2 className="w-3.5 h-3.5" />
                ) : (
                  <VolumeX className="w-3.5 h-3.5" />
                )}
                <span>
                  {audioSuspended ? 'Aktifkan Suara' : audioEnabled ? 'Suara ON' : 'Mute'}
                </span>
              </button>
            )}

            {status === 'paused' ? (
              <button
                type="button"
                onClick={handleResume}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" /> Lanjutkan
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePause}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" /> Jeda
              </button>
            )}

            <button
              type="button"
              onClick={handleSnapshot}
              disabled={status !== 'live'}
              title="Simpan Snapshot PNG"
              className="p-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={handleToggleFullscreen}
              title={isFullscreen ? 'Keluar Fullscreen' : 'Fullscreen'}
              className="p-1.5 rounded-lg bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              {isFullscreen ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Video Viewport */}
        <div className="relative bg-black flex items-center justify-center aspect-video w-full overflow-hidden">
          {mode === 'raw' && status !== 'paused' && (
            <canvas
              ref={canvasRef}
              className="w-full h-full object-contain bg-black"
            />
          )}

          {mode === 'compat' && status !== 'paused' && compatUrl && (
            <img
              ref={compatImgRef}
              src={compatUrl}
              alt={`Live CH${channel} ${device.trackerName}`}
              onLoad={() => setStatus('live')}
              onError={() => {
                setStatus('error');
                setStatusMessage('Gagal memuat stream mode kompatibilitas. Pastikan unit online.');
              }}
              className="w-full h-full object-contain bg-black"
            />
          )}

          {/* Overlay Connecting */}
          {status === 'connecting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950/80 text-white p-6 text-center">
              <AppLoader variant="orbit" size="md" color="#38bdf8" />
              <div className="text-sm font-bold">{statusMessage}</div>
              <div className="text-[11px] text-slate-400">
                Unit {device.trackerName} · CH{channel} ({quality === 'sub' ? 'SD Hemat Kuota' : 'HD'})
              </div>
            </div>
          )}

          {/* Overlay Paused */}
          {status === 'paused' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950/90 text-white p-6 text-center">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/20 text-amber-400 flex items-center justify-center border border-amber-500/30">
                <Video className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold max-w-md">
                {pausedReason || 'Live stream dijeda untuk menghemat kuota SIM.'}
              </div>
              <button
                type="button"
                onClick={handleResume}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white shadow-lg cursor-pointer"
              >
                <Play className="w-4 h-4" /> Lanjutkan Menonton (5 Menit)
              </button>
            </div>
          )}

          {/* Overlay Error */}
          {status === 'error' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-slate-950/90 text-white p-6 text-center">
              <div className="w-12 h-12 rounded-2xl bg-rose-500/20 text-rose-400 flex items-center justify-center border border-rose-500/30">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="text-sm font-bold max-w-md">{statusMessage}</div>
              <div className="flex items-center gap-2">
                {canStream && (
                  <button
                    type="button"
                    onClick={handleResume}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Coba Lagi
                  </button>
                )}
                {canStream && mode === 'raw' && (
                  <button
                    type="button"
                    onClick={() => {
                      setMode('compat');
                      setStatus('connecting');
                      setReconnectSeq((n) => n + 1);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                  >
                    Coba Mode Kompatibilitas
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Telemetry & Efficiency Footer */}
        <div className="px-4 sm:px-5 py-2.5 bg-slate-50 dark:bg-slate-950/90 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
          <div className="flex items-center gap-3 flex-wrap font-mono tabular-nums">
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold font-sans">
              <Radio className="w-3.5 h-3.5" />
              {mode === 'raw' ? 'Zero-Transcode WS' : 'Mode Kompatibilitas (10 FPS)'}
            </span>
            {mode === 'raw' && (
              <>
                <span>{formatCodecBadge(codecStr)}</span>
                {confirmedBitrate !== null && (
                  <span
                    className={`px-1.5 py-0.5 rounded font-sans font-bold text-[10px] ${
                      confirmedBitrate === 0
                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                        : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                    }`}
                  >
                    {confirmedBitrate === 0 ? 'HD' : 'SD'}
                  </span>
                )}
                {resolution && <span>{resolution}</span>}
                <span>{fps} fps</span>
                <span>{kbps} kbps</span>
                {audioEnabled && audioInfo && (
                  <span className="text-sky-600 dark:text-sky-400">{audioInfo}</span>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <span className="inline-flex items-center gap-1 text-sky-600 dark:text-sky-400 font-semibold">
              <Users className="w-3.5 h-3.5" />
              {viewers} penonton {viewers > 1 ? '(1× kuota SIM · shared)' : ''}
            </span>
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
              Auto-stop aktif
            </span>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
