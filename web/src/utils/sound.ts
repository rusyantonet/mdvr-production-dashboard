import type { AlarmSeverity } from '../types';

interface SoundManifestEntry {
  name: string;
  baseName: string;
  ext: string;
  mtimeMs: number;
  url: string;
}

let audioCtx: AudioContext | null = null;
let manifestFiles: SoundManifestEntry[] = [];
let manifestFetchedAt = 0;
let manifestPromise: Promise<SoundManifestEntry[]> | null = null;
let activeAudio: HTMLAudioElement | null = null;
let lastPlayedAt = 0;
let lastPlayedRank = 0;

const MANIFEST_TTL_MS = 15000;
export const ALARM_SOUND_COOLDOWN_MS = 4000;

export const ALARM_SEVERITY_RANK: Record<AlarmSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

function getCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  return audioCtx;
}

function playSynthAlarmSound(severity: AlarmSeverity): void {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const tone = (freq: number, start: number, dur: number, peak: number) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = severity === 'critical' ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(peak, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, start + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  };
  if (severity === 'critical') {
    tone(880, now, 0.14, 0.14);
    tone(1174.66, now + 0.16, 0.22, 0.16);
  } else if (severity === 'high') {
    tone(740, now, 0.15, 0.1);
  } else {
    tone(587.33, now, 0.12, 0.07);
  }
}

async function loadSoundManifest(force = false): Promise<SoundManifestEntry[]> {
  if (typeof window === 'undefined') return [];
  const now = Date.now();
  if (!force && manifestFetchedAt > 0 && now - manifestFetchedAt < MANIFEST_TTL_MS) {
    return manifestFiles;
  }
  if (manifestPromise) return manifestPromise;

  manifestPromise = fetch('/sounds/manifest.json', { cache: 'no-store' })
    .then(async (res) => {
      if (!res.ok) return manifestFiles;
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return manifestFiles;
      const json = (await res.json()) as { files?: SoundManifestEntry[] };
      if (Array.isArray(json.files)) {
        manifestFiles = json.files;
        manifestFetchedAt = Date.now();
      }
      return manifestFiles;
    })
    .catch(() => manifestFiles)
    .finally(() => {
      manifestPromise = null;
    });

  return manifestPromise;
}

function pickSoundForSeverity(
  files: SoundManifestEntry[],
  severity: AlarmSeverity
): SoundManifestEntry | null {
  if (!files || files.length === 0) return null;

  const priorities: string[] =
    severity === 'critical'
      ? ['critical', 'alarm', 'default']
      : severity === 'high'
      ? ['high', 'alarm', 'default']
      : severity === 'medium'
      ? ['medium', 'alarm', 'default']
      : ['low', 'alarm', 'default'];

  for (const target of priorities) {
    const exact = files.find((f) => f.baseName === target);
    if (exact) return exact;
  }

  // Jika user hanya menaruh 1 file audio dengan nama bebas (mis. sirene.mp3), langsung pakai file tersebut
  return files[0] || null;
}

// Preload daftar file suara custom & unlock AudioContext pada sentuhan pertama (wajib di iOS/Android mobile)
if (typeof window !== 'undefined') {
  loadSoundManifest(true).catch(() => {});
  const unlockAudio = () => {
    getCtx();
    window.removeEventListener('pointerdown', unlockAudio);
    window.removeEventListener('touchstart', unlockAudio);
    window.removeEventListener('keydown', unlockAudio);
  };
  window.addEventListener('pointerdown', unlockAudio, { passive: true });
  window.addEventListener('touchstart', unlockAudio, { passive: true });
  window.addEventListener('keydown', unlockAudio, { passive: true });
}

export function playAlarmSound(
  severity: AlarmSeverity,
  options?: { force?: boolean }
): void {
  if (typeof window === 'undefined') return;

  const now = Date.now();
  const rank = ALARM_SEVERITY_RANK[severity] ?? 1;
  // Anti-spam audio cooldown (4 detik): cegah bunyi terpotong saat burst alarm bersamaan,
  // namun alarm ber-severity lebih tinggi (mis. critical) selalu boleh menyela severity lebih rendah.
  if (!options?.force && now - lastPlayedAt < ALARM_SOUND_COOLDOWN_MS && rank <= lastPlayedRank) {
    return;
  }
  lastPlayedAt = now;
  lastPlayedRank = rank;

  const playEntry = (entry: SoundManifestEntry | null) => {
    if (!entry) {
      playSynthAlarmSound(severity);
      return;
    }

    try {
      if (activeAudio) {
        activeAudio.pause();
        activeAudio.currentTime = 0;
      }
      const audio = new Audio(entry.url);
      audio.volume = severity === 'critical' ? 1.0 : severity === 'high' ? 0.85 : 0.7;
      activeAudio = audio;
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          // Fallback ke synth Web Audio jika file gagal diputar
          playSynthAlarmSound(severity);
        });
      }
    } catch {
      playSynthAlarmSound(severity);
    }
  };

  // Jika manifest sudah dimuat dan masih fresh, putar instan tanpa delay network
  if (manifestFetchedAt > 0 && Date.now() - manifestFetchedAt < MANIFEST_TTL_MS) {
    playEntry(pickSoundForSeverity(manifestFiles, severity));
    return;
  }

  // Muat ulang manifest (mis. jika user baru saja menambahkan/mengganti file audio di folder sounds)
  loadSoundManifest(true)
    .then((files) => {
      playEntry(pickSoundForSeverity(files, severity));
    })
    .catch(() => {
      playSynthAlarmSound(severity);
    });
}

export function previewAlarmSound(severity: AlarmSeverity = 'critical'): void {
  manifestFetchedAt = 0;
  playAlarmSound(severity, { force: true });
}
