import { useEffect, useState } from 'react';
import { Download, Share, Smartphone, X } from 'lucide-react';
import { toast } from 'sonner';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

function isIosSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS/.test(ua);
  return isIos && isSafari;
}

export function PwaInstallButton() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState<boolean>(() => isRunningStandalone());
  const [iosGuideOpen, setIosGuideOpen] = useState(false);

  const showIosInstall = !installed && !deferredPrompt && isIosSafari();

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
      toast.success('Aplikasi MineSafeDrive berhasil di-install!');
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  if (installed || (!deferredPrompt && !showIosInstall)) {
    return null;
  }

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null);
      }
      return;
    }
    if (showIosInstall) {
      setIosGuideOpen(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleInstallClick}
        title="Install aplikasi di Desktop / HP Anda"
        className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg bg-live-soft hover:opacity-90 border border-live-line text-xs font-semibold text-live transition-opacity cursor-pointer"
      >
        <Download className="w-3.5 h-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">Install App</span>
      </button>

      {iosGuideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Panduan install aplikasi iOS"
          className="fixed inset-0 z-60 flex items-center justify-center bg-scrim backdrop-blur-xs p-4"
        >
          <div className="fixed inset-0" onClick={() => setIosGuideOpen(false)} aria-hidden="true" />
          <div className="animate-modal-in relative z-10 w-full max-w-sm rounded-modal bg-surface border border-line shadow-modal p-5 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="p-2 rounded-control bg-accent-soft text-accent border border-accent-line">
                  <Smartphone className="w-4 h-4" aria-hidden="true" />
                </span>
                <div>
                  <h4 className="text-sm font-bold text-ink">
                    Install di iPhone / iPad
                  </h4>
                  <p className="text-[11px] text-ink-secondary">Buka penuh layaknya aplikasi native</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIosGuideOpen(false)}
                aria-label="Tutup panduan install"
                className="p-1 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-subtle transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <ol className="space-y-2.5 text-xs text-ink-secondary list-decimal pl-4">
              <li>
                Ketuk ikon <b className="inline-flex items-center gap-0.5 text-accent"><Share className="w-3.5 h-3.5" aria-hidden="true" /> Share</b> di bilah bawah Safari.
              </li>
              <li>
                Scroll ke bawah lalu pilih <b className="text-ink">Add to Home Screen</b> (<i>Tambah ke Layar Utama</i>).
              </li>
              <li>
                Ketuk <b className="text-ink">Add</b> — ikon <b className="text-ink">MineSafeDrive</b> langsung muncul di layar utama HP Anda.
              </li>
            </ol>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setIosGuideOpen(false)}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-accent-solid hover:bg-accent-hover text-white transition-colors cursor-pointer"
              >
                Mengerti
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
