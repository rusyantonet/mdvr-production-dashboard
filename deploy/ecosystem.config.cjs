// PM2 Process Configuration — MineSafeDrive Production (Ubuntu LTS)
// Jalankan dari root proyek: pm2 start deploy/ecosystem.config.cjs
//
// PENTING:
// Wajib `instances: 1` dan `exec_mode: 'fork'` karena SessionManager,
// ProductionBridge (polling 15s + SSE), LoginRateLimiter, dan SQLite WAL
// berjalan dalam 1 proses tunggal (single-node stateful BFF).

module.exports = {
  apps: [
    {
      name: 'minesafedrive',
      script: 'server/index.js',
      cwd: '/var/www/minesafedrive', // Sesuaikan dengan path instalasi di VPS Anda
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '2G',
      kill_timeout: 15000,
      listen_timeout: 10000,
      min_uptime: '15s',
      max_restarts: 10,
      restart_delay: 3000,
      env: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: 4000,
      },
      // Log stdout/stderr PM2 (selain file log harian NDJSON jika LOG_DIR diaktifkan di .env)
      out_file: '/var/log/minesafedrive/pm2-out.log',
      error_file: '/var/log/minesafedrive/pm2-error.log',
      merge_logs: true,
      time: true,
    },
  ],
};
