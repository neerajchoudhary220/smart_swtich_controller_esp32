module.exports = {
  apps: [
    {
      name: 'iot-smart-switch',
      script: 'src/server.js',
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      watch: false,
      min_uptime: '10s',
      max_restarts: 15,
      exp_backoff_restart_delay: 500,
      max_memory_restart: '300M',
      // HOST and PORT are loaded from .env so PM2 does not silently override them
      env: {
        NODE_ENV: 'production'
      },
      error_file: './logs/pm2-error.log',
      out_file: './logs/pm2-out.log',
      time: true,
      kill_timeout: 5000
    }
  ]
};

