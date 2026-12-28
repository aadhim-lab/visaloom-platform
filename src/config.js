const env = process.env;
export const config = {
  prod: env.NODE_ENV === 'production',
  port: Number(env.PORT) || 3000,
  db: {
    host: env.DB_HOST || '127.0.0.1',
    port: Number(env.DB_PORT) || 3306,
    database: env.DB_NAME || 'visaloom',
    user: env.DB_USER || 'visaloom',
    password: env.DB_PASSWORD || '',
  },
  appKey: env.APP_KEY || '',
  model: env.ANTHROPIC_MODEL || 'claude-opus-5-6',
  hasAI: () => Boolean(process.env.ANTHROPIC_API_KEY),
  aiDailyLimit: Number(env.AI_DAILY_LIMIT) || 300,
  sessionDays: 7,
};
if (!/^[0-9a-f]{64}$/i.test(config.appKey)) {
  if (config.prod) throw new Error('APP_KEY must be 64 hex characters. Create one with: openssl rand -hex 32');
  config.appKey = '0'.repeat(64);
}
