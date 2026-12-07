// Local static & simulated-Drive development server. Invented data only.
// Usage:
//   node scripts/serve-sandbox.mjs [--port=4173] [--drive-sim] [--seed=none|synthetic|position|dense-1y|dense-3y|dense-5y] [--format=lean-ledger-v1|full-snapshot-v1] [--latency=none|phone|slow]
import { startSandboxServer } from './lib/sandbox-server.mjs';

const args = Object.fromEntries(
	process.argv.slice(2)
		.map(arg => arg.replace(/^--/, '').split('='))
		.map(([k, v]) => [k, v ?? true])
);

if (args.help) {
	console.log(`Usage: node scripts/serve-sandbox.mjs [options]
  --port=4173             Port to bind (default 4173; 0 for ephemeral)
  --host=127.0.0.1        Host to bind
  --drive-sim             Enable in-memory simulated Google Drive + Auth + Picker
  --seed=<name>           Pre-seed primary folder: none (default), synthetic, position, dense-1y, dense-3y, dense-5y
  --format=<name>         lean-ledger-v1 (default) or full-snapshot-v1
  --profile=<name>        stable, server-settling (default), or slow-server-settling
  --latency=<name>        none (default), phone, or slow
  --auto-confirm          Auto-accept window.confirm dialogs in simulated browser sessions`);
	process.exit(0);
}

const port = Number(args.port ?? 4173);
const host = String(args.host ?? '127.0.0.1');
const driveSim = Boolean(args['drive-sim']);
const seed = typeof args.seed === 'string' ? args.seed : 'none';
const format = typeof args.format === 'string' ? args.format : 'lean-ledger-v1';
const profile = typeof args.profile === 'string' ? args.profile : 'server-settling';
const latency = typeof args.latency === 'string' ? args.latency : 'none';
const autoConfirm = Boolean(args['auto-confirm']);

const srv = await startSandboxServer({ port, host, driveSim, seed, format, profile, latency, autoConfirm });
console.log(JSON.stringify({
	status: 'listening',
	subpathUrl: srv.subpathUrl,
	rootUrl: srv.rootUrl,
	driveSim,
	seed,
	format,
	latency,
	...(driveSim ? { statusEndpoint: `${srv.rootUrl}__sim__/status` } : {}),
}));

const shutdown = async () => {
	await srv.close();
	process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
