import { useState } from 'react';
import {
  Activity,
  AlertCircle,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Moon,
  Radio,
  ShieldCheck,
  Sun,
  User,
} from 'lucide-react';
import { api } from '../api';
import type { AuthUser, MapClientConfig } from '../types';
import { FullScreenLoader, InlineButtonLoader } from './AppLoader';
import { PwaInstallButton } from './PwaInstallButton';

interface LoginPageProps {
  serverUrl?: string;
  initialNotice?: string | null;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onLoginSuccess: (user: AuthUser, mapConfig?: MapClientConfig) => void;
}

const HIGHLIGHTS = [
  {
    icon: Radio,
    title: 'Realtime DMS / ADAS / BSD & Live Video',
    desc: 'Deteksi kelelahan, distraksi, FCW, LDW, blind spot, dan live kamera MDVR.',
    accent: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/12 border-emerald-500/25',
  },
  {
    icon: ShieldCheck,
    title: 'Validasi Alarm 2 Arah',
    desc: 'Verifikasi True/False Alarm cepat dengan sinkronisasi penuh & akurasi AI.',
    accent: 'text-sky-600 dark:text-sky-400 bg-sky-500/12 border-sky-500/25',
  },
  {
    icon: Layers,
    title: 'Multi-Layer Custom GeoTIFF',
    desc: 'Ortofoto drone area tambang/pit otomatis terload presisi per akun aktif.',
    accent: 'text-amber-600 dark:text-amber-400 bg-amber-500/12 border-amber-500/25',
  },
  {
    icon: Activity,
    title: 'Fatigue Escalation & Analitik Shift',
    desc: 'Peringatan fatigue berulang otomatis serta evaluasi jam rawan shift siang/malam.',
    accent: 'text-rose-600 dark:text-rose-400 bg-rose-500/12 border-rose-500/25',
  },
];

export function LoginPage({
  initialNotice,
  darkMode,
  onToggleDarkMode,
  onLoginSuccess,
}: LoginPageProps) {
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUser = userId.trim();
    if (!cleanUser || !password) {
      setError('Masukkan Username dan Password akun Anda.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await api.login({ userId: cleanUser, password });
      onLoginSuccess(res.user, res.mapConfig);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Login gagal. Periksa kembali akun Anda.';
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col relative overflow-hidden transition-colors">
      {/* Subtle Command-Center Grid & Ambient Glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden msd-grid-bg" aria-hidden="true">
        <div className="absolute -top-40 -left-32 w-[28rem] h-[28rem] rounded-full bg-sky-500/12 dark:bg-sky-500/15 blur-3xl" />
        <div className="absolute -bottom-40 -right-32 w-[28rem] h-[28rem] rounded-full bg-emerald-500/12 dark:bg-emerald-500/15 blur-3xl" />
      </div>

      {/* Top Bar */}
      <header className="relative z-10 w-full max-w-6xl mx-auto px-6 py-5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-white p-1.5 flex items-center justify-center shadow-md shadow-slate-900/10 ring-1 ring-slate-200/90 dark:ring-white/15 shrink-0">
            <img
              src="/icons/logo.png"
              alt="MineSafeDrive"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="leading-tight">
            <img
              src={darkMode ? '/icons/label-dark.png' : '/icons/label-light.png'}
              alt="MineSafeDrive"
              className="h-[18px] sm:h-5 w-auto object-contain"
            />
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Fleet Safety &amp; Fatigue Monitoring
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <PwaInstallButton />
          <button
            type="button"
            onClick={onToggleDarkMode}
            aria-label={darkMode ? 'Beralih ke mode terang' : 'Beralih ke mode gelap'}
            aria-pressed={darkMode}
            className="min-h-10 min-w-10 p-2 rounded-xl bg-white/90 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-sky-500/50 transition-colors flex items-center justify-center cursor-pointer"
            title={darkMode ? 'Beralih ke mode terang' : 'Beralih ke mode gelap'}
          >
            {darkMode ? (
              <Sun className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </header>

      {/* Main Split-Screen Container */}
      <main className="relative z-10 flex-1 w-full max-w-6xl mx-auto px-6 py-6 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 lg:items-stretch">
          {/* Left Showcase Panel (Desktop) */}
          <div className="hidden lg:flex lg:col-span-7 flex-col justify-between gap-7">
            <div className="space-y-3.5">
              <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                Fleet Monitoring Platform
              </span>
              <h1 className="text-3xl xl:text-[2.15rem] font-extrabold tracking-tight text-slate-900 dark:text-white leading-[1.2] text-balance">
                Pantau Keselamatan Armada &amp; Validasi Fatigue{' '}
                <span className="bg-linear-to-r from-sky-500 to-emerald-500 bg-clip-text text-transparent">
                  Secara Realtime
                </span>
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                Didukung oleh teknologi GIS dan DVR, pantau lokasi, status, serta video setiap kendaraan secara real-time untuk meningkatkan efisiensi dan keamanan pengelolaan armada.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4">
              {HIGHLIGHTS.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="h-full flex flex-col rounded-2xl bg-white/90 dark:bg-slate-900/80 backdrop-blur-sm border border-slate-200/90 dark:border-slate-800/90 p-4 gap-2 shadow-xs hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
                  >
                    <span
                      className={`inline-flex items-center justify-center w-8 h-8 rounded-xl border shrink-0 ${item.accent}`}
                    >
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </span>
                    <div className="text-xs font-bold text-slate-900 dark:text-white leading-snug">
                      {item.title}
                    </div>
                    <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                      {item.desc}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right Standalone Login Card (Proporsional & Sejajar Atas-Bawah dengan Panel Kiri) */}
          <div className="lg:col-span-5 flex justify-center lg:justify-end">
            <div className="w-full max-w-md lg:max-w-none flex flex-col justify-between rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-800 shadow-2xl shadow-slate-900/10 dark:shadow-black/50 p-7 sm:p-8 gap-6">
              <div className="space-y-5">
                <div className="space-y-1.5">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400">
                    <Lock className="w-3.5 h-3.5" />
                    Akses Operator
                  </div>
                  <h2 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-white">
                    Masuk ke Akun MineSafeDrive
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Data armada, alarm, dan layer peta custom akan otomatis disesuaikan dengan akun Anda.
                  </p>
                </div>

                {initialNotice && !error && (
                  <div className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{initialNotice}</span>
                  </div>
                )}

                {error && (
                  <div
                    id="login-error"
                    role="alert"
                    className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/35 text-xs text-rose-700 dark:text-rose-300"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="msd-userid"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Username
                    </label>
                    <div className="relative">
                      <User
                        className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="msd-userid"
                        type="text"
                        autoComplete="username"
                        autoFocus
                        required
                        disabled={submitting}
                        aria-invalid={Boolean(error)}
                        aria-describedby={error ? 'login-error' : undefined}
                        value={userId}
                        onChange={(e) => {
                          setUserId(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="Masukkan User ID"
                        className="w-full min-h-11 pl-10 pr-3.5 py-2.5 rounded-xl text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:border-sky-500 disabled:opacity-60 transition-colors"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="msd-password"
                      className="block text-xs font-semibold text-slate-700 dark:text-slate-200"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <Lock
                        className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="msd-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        disabled={submitting}
                        aria-invalid={Boolean(error)}
                        aria-describedby={error ? 'login-error' : undefined}
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          if (error) setError(null);
                        }}
                        placeholder="Masukkan password"
                        className="w-full min-h-11 pl-10 pr-11 py-2.5 rounded-xl text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 focus:border-sky-500 disabled:opacity-60 transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                        aria-pressed={showPassword}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-2 rounded-lg text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
                        title={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" aria-hidden="true" />
                        ) : (
                          <Eye className="w-4 h-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    aria-busy={submitting}
                    className="w-full min-h-11 py-2.5 px-4 rounded-xl text-sm font-bold text-white bg-linear-to-r from-sky-600 to-emerald-600 hover:from-sky-500 hover:to-emerald-500 active:scale-[0.99] shadow-lg shadow-sky-600/25 transition flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {submitting ? (
                      <>
                        <InlineButtonLoader color="#ffffff" size="sm" />
                        Memverifikasi akun &amp; memuat armada...
                      </>
                    ) : (
                      'Masuk ke Dashboard'
                    )}
                  </button>
                </form>
              </div>

              <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800/80 flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" aria-hidden="true" />
                  Sesi terisolasi per akun
                </span>
                <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">MSD Auth</span>
              </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="relative z-10 text-center text-[11px] text-slate-500 dark:text-slate-400 py-4 px-4">
        MineSafeDrive · 2026
      </footer>

      <FullScreenLoader
        open={submitting}
        label="Memverifikasi akun ..."
        sublabel="Mengautentikasi kredensial & memuat daftar armada produksi"
      />
    </div>
  );
}
