=== CUSTOM SUARA NOTIFIKASI POPUP ALARM ===

Letakkan file audio custom Anda (.mp3, .wav, .ogg, atau .m4a) di folder ini:
  C:\Users\rusya\develop\mdvr-production-dashboard\web\public\sounds\

ATURAN PEMILIHAN OTOMATIS:
1. Jika ingin 1 suara yang sama untuk SEMUA alarm:
   - Beri nama: alarm.mp3 (atau default.mp3, atau nama bebas apa saja jika hanya ada 1 file).

2. Jika ingin suara BERBEDA berdasarkan tingkat keparahan (severity):
   - critical.mp3  -> untuk alarm Critical (Fatigue / DMS Kritis / Overspeed Kritis)
   - high.mp3      -> untuk alarm High
   - medium.mp3    -> untuk alarm Medium
   - low.mp3       -> untuk alarm Low
   - alarm.mp3     -> fallback jika salah satu severity di atas tidak punya file sendiri

CATATAN:
- Format yang didukung: .mp3, .wav, .ogg, .m4a
- Tidak perlu rebuild (npm run build) setelah menaruh atau mengganti file audio di folder ini.
  Perubahan otomatis terdeteksi dalam beberapa detik (atau langsung setelah refresh browser).
- Jika folder ini kosong (tidak ada file audio), sistem otomatis memakai suara beep bawaan (Web Audio API).
