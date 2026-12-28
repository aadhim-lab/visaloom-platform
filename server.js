import { config } from './src/config.js';
import { migrate, pool } from './src/db.js';
import { createApp, startJobs } from './src/app.js';

const server = createApp().listen(config.port, () => console.log(`Visaloom listening on ${config.port}`));
// The database can come up after the app does, so keep trying instead of exiting.
(async function ready(wait = 1000) {
  try {
    await migrate();
    startJobs();
    console.log('Database ready');
  } catch (e) {
    console.error('Database not ready:', e.code || e.message);
    setTimeout(ready, wait, Math.min(wait * 2, 30000));
  }
})();
process.on('SIGTERM', () => server.close(() => pool.end().then(() => process.exit(0))));
