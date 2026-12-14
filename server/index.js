import { config } from './config.js';
import { startServer } from './app.js';

const app = await startServer();
const scheme = config.tlsCert ? 'https' : 'http';
console.log(`chattables listening on ${scheme}://${config.host}:${app.port}`);
if (config.port2) console.log(`  also listening on port ${config.port2}`);
console.log(`  data: ${config.dataDir}`);
if (!config.roturAppId) console.log('  rotur: bio verification only (set ROTUR_APP_ID to enable OAuth linking)');
if (!config.giphyKey) console.log('  gifs: upload/paste only (set GIPHY_API_KEY to enable search)');

let closing = false;
async function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`\n${signal}: shutting down`);
  await app.close();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
