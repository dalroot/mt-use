#!/usr/bin/env node
import { createDaemon } from '../src/daemon.js';

const args = process.argv.slice(2);
const value = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
if (args.includes('--help')) {
  console.log('Usage: mtused [--mock] [--socket /path/mt-use.sock] [--symbols XAUUSD,EURUSD]');
  process.exit(0);
}
const daemon = createDaemon({
  mock: args.includes('--mock'),
  socketPath: value('--socket'),
  symbols: (value('--symbols') || 'XAUUSD').split(',').map((s) => s.trim()).filter(Boolean),
});
const health = await daemon.start();
console.log(JSON.stringify({ ok: true, event: 'daemon_started', health }));
const shutdown = async () => { await daemon.stop(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
