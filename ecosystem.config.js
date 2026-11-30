// PM2 process config for a VM/bare-metal deployment (an alternative to the
// Docker setup in docker-compose.yml). Used by deploy.sh.

module.exports = {
  apps: [{
    name: 'coffeeshop',
    script: './dist/index.js',
    instances: 'max',
    exec_mode: 'cluster',
    env: {
      NODE_ENV: 'production',
      PORT: 5000
    },
    env_file: '.env.production',
    error_file: './logs/err.log',
    out_file: './logs/out.log',
    log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
    merge_logs: true,
    autorestart: true,
    max_memory_restart: '1G',
    watch: false,
    max_restarts: 10,
    min_uptime: '10s',
    kill_timeout: 5000
  }]
};
