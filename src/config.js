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
  /** An open model on our own server. It is used unless a Claude key is set. */
  localUrl: (env.LOCAL_AI_URL || '').replace(/\/+$/, ''),
  localKey: env.LOCAL_AI_KEY || '',
  localName: env.LOCAL_AI_NAME || 'Qwen 3.5 2B',
  localTimeout: Number(env.LOCAL_AI_TIMEOUT_MS) || 45000,
  /** Which model answers: 'claude', 'local' or '' for built-in rules only. */
  ai: () => (process.env.ANTHROPIC_API_KEY ? 'claude' : config.localUrl ? 'local' : ''),
  hasAI: () => config.ai() !== '',
  aiDailyLimit: Number(env.AI_DAILY_LIMIT) || 300,
  sessionDays: 7,
};
if (!/^[0-9a-f]{64}$/i.test(config.appKey)) {
  if (config.prod) throw new Error('APP_KEY must be 64 hex characters. Create one with: openssl rand -hex 32');
  config.appKey = '0'.repeat(64);
}
