import type { AlarmSeverity } from '../types';

let audioCtx: AudioContext | null = null;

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

export function playAlarmSound(severity: AlarmSeverity): void {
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
