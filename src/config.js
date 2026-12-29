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
  /** Everyone who tries the demo works in the same sample company, so changes show on every device. Set to 0 for a private copy each. */
  sharedDemo: env.DEMO_SHARED !== '0',
  /** The shared sample company starts fresh after this many days, once nobody is using it. */
  demoDays: 7,
  /** Files that visitors add to the shared demo are removed after this many hours. */
  demoFileHours: 24,
  /** A company workspace is kept until nobody has signed in for this long. */
  companyDays: 180,
  /** Files are removed this many days after a case closes. */
  fileDays: 30,
  maxFiles: 40e6,
  siteUrl: (env.SITE_URL || 'https://visavara.intelliaadhi.io').replace(/\/+$/, ''),
  /** Real email starts with a mail server and a sender, or with a mailbox key. Until then emails are only shown on screen. */
  mail: { url: env.SMTP_URL || '', from: env.MAIL_FROM || '', key: env.MAIL_API_KEY || '', box: env.MAIL_API_MAILBOX || '', api: env.MAIL_API_URL || '' },
  /** Real online payment starts when both are set. Until then it is simulated. */
  razorpay: { id: env.RAZORPAY_KEY_ID || '', secret: env.RAZORPAY_KEY_SECRET || '', url: env.RAZORPAY_URL || 'https://api.razorpay.com' },
  hasMail: () => Boolean(config.mail.key || (config.mail.url && config.mail.from)),
  hasPay: () => Boolean(config.razorpay.id && config.razorpay.secret),
  /** Shown to users. Empty means a clearly marked gap. */
  helpline: env.HELPLINE || '',
  grievance: { name: env.GRIEVANCE_NAME || '', contact: env.GRIEVANCE_CONTACT || '' },
  bank: env.BANK_DETAILS || '',
};
if (!/^[0-9a-f]{64}$/i.test(config.appKey)) {
  if (config.prod) throw new Error('APP_KEY must be 64 hex characters. Create one with: openssl rand -hex 32');
  config.appKey = '0'.repeat(64);
}
