// Fast, cross-platform preflight and verification runner for agents developing Finance Tracker.
// Usage:
//   node scripts/agent-check.mjs [--fast] [--full] [--syntax] [--contracts] [--guarded] [--ui] [--journeys] [--journey=<name>] [--bench] [--tests=a,b] [--all-tests]
import { execFileSync, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, plan } from './check-guarded-code.mjs';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const args = Object.fromEntries(
	process.argv.slice(2)
		.map(arg => arg.replace(/^--/, '').split('='))
		.map(([k, v]) => [k, v ?? true])
);

if (args.help) {
	console.log(`Usage: node scripts/agent-check.mjs [options]
Modes (defaults to --fast if no individual check flag is passed):
  --fast           Run --syntax, --contracts, --guarded, and --journeys (~30s)
  --full           Run --syntax, --contracts, --guarded, --ui, --journeys, and --bench --quick
Individual checks:
  --syntax         Check syntax (node --check) of all js/, components/, prototype/, scripts/ files
  --contracts      Run audit-error-codes, generate-error-code-docs --check, and check-docs
  --guarded        Check changed paths (including working tree) against .github/guarded-code.json
  --ui             Run scripts/check-apple-ui.cjs across all 9 viewports
  --journeys       Run scripts/verify-journeys.mjs (pass --journey=<name> to filter)
  --bench          Run scripts/bench-app.mjs --quick
  --tests=a,b      Run specific tests/<name>.test.mjs files
  --all-tests      Run the full Node suite (FINANCE_EXTENDED_STORAGE_TESTS=1)`);
	process.exit(0);
}

const explicitMode = ['fast', 'full', 'syntax', 'contracts', 'guarded', 'ui', 'journeys', 'bench', 'tests', 'all-tests']
	.some(flag => Boolean(args[flag]));
const useFast = Boolean(args.fast) || !explicitMode;
const useFull = Boolean(args.full);

const want = {
	syntax: Boolean(args.syntax) || useFast || useFull,
	contracts: Boolean(args.contracts) || useFast || useFull,
	guarded: Boolean(args.guarded) || useFast || useFull,
	ui: Boolean(args.ui) || useFull,
	journeys: Boolean(args.journeys) || Boolean(args.journey) || useFast || useFull,
	bench: Boolean(args.bench) || useFull,
	tests: typeof args.tests === 'string' ? args.tests.split(',').map(s => s.trim()).filter(Boolean) : [],
	allTests: Boolean(args['all-tests']),
};

function runNode(scriptArgs, { env = {} } = {}) {
	const res = spawnSync(process.execPath, scriptArgs, {
		cwd: REPO_ROOT,
		stdio: 'inherit',
		env: { ...process.env, ...env },
	});
	if (res.error) throw res.error;
	if (res.status !== 0) {
		throw new Error(`Command failed (exit ${res.status}): node ${scriptArgs.join(' ')}`);
	}
}

function collectJsFiles(dir) {
	const files = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) files.push(...collectJsFiles(full));
		else if (entry.isFile() && /\.(?:js|mjs|cjs)$/.test(entry.name)) files.push(full);
	}
	return files;
}

async function step(name, fn) {
	const t0 = performance.now();
	console.log(`\n==> ${name}`);
	await fn();
	console.log(`OK  ${name} (${((performance.now() - t0) / 1000).toFixed(2)}s)`);
}

if (want.syntax) {
	await step('Syntax check (js, components, prototype, scripts)', () => {
		const files = ['js', 'components', 'prototype', 'scripts']
			.flatMap(dir => collectJsFiles(join(REPO_ROOT, dir)));
		for (const file of files) {
			const res = spawnSync(process.execPath, ['--check', file], { cwd: REPO_ROOT, stdio: 'pipe', encoding: 'utf8' });
			if (res.status !== 0) {
				throw new Error(`Syntax check failed in ${relative(REPO_ROOT, file)}:\n${res.stderr}`);
			}
		}
		console.log(`Checked ${files.length} JS/MJS/CJS files.`);
	});
}

if (want.contracts) {
	await step('Diagnostic codes and documentation contracts', () => {
		runNode(['scripts/audit-error-codes.mjs']);
		runNode(['scripts/generate-error-code-docs.mjs', '--check']);
		runNode(['scripts/check-docs.mjs']);
	});
}

if (want.guarded) {
	await step('Guarded-code impact check', () => {
		const git = gitArgs => execFileSync('git', gitArgs, { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
		const baseRef = git(['rev-parse', '--verify', 'origin/main']) || git(['rev-parse', 'HEAD']);
		const headRef = git(['rev-parse', 'HEAD']);
		const committed = plan({ cwd: REPO_ROOT, base: baseRef, head: headRef });
		const dirty = git(['status', '--porcelain'])
			.split(/\r?\n/)
			.filter(Boolean)
			.map(line => line.slice(3).replace(/^"|"$/g, '').split(' -> ').pop().replaceAll('\\', '/'));
		const guardedArea = committed.areas.length > 0 || committed.controlPaths.length > 0;
		console.log(`Committed diff vs origin/main: ${guardedArea ? 'GUARDED' : 'unguarded'} (areas: ${committed.areas.map(a => a.id).join(', ') || 'none'})`);
		if (dirty.length) {
			const policy = JSON.parse(readFileSync(join(REPO_ROOT, '.github/guarded-code.json'), 'utf8'));
			const dirtyClassified = classify(dirty, policy);
			const dirtyGuarded = dirtyClassified.areas.length > 0 || dirtyClassified.controlPaths.length > 0;
			console.log(`Uncommitted paths (${dirty.length}): ${dirtyGuarded ? 'GUARDED (' + dirtyClassified.areas.map(a => a.id).join(', ') + ')' : 'unguarded'}`);
		}
	});
}

if (want.tests.length) {
	await step(`Targeted Node tests (${want.tests.join(', ')})`, () => {
		const files = want.tests.map(name => {
			if (name.endsWith('.test.mjs')) return name.startsWith('tests/') ? name : `tests/${name}`;
			return `tests/${name}.test.mjs`;
		});
		runNode(['--max-old-space-size=768', '--test', '--test-concurrency=1', ...files]);
	});
}

if (want.allTests) {
	await step('Full Node test suite', () => {
		runNode(['--max-old-space-size=768', '--test', '--test-concurrency=1', 'tests/*.test.mjs'], {
			env: { FINANCE_EXTENDED_STORAGE_TESTS: '1' },
		});
	});
}

if (want.ui) {
	await step('Apple UI 9-viewport browser check', () => {
		runNode(['scripts/check-apple-ui.cjs']);
	});
}

if (want.journeys) {
	await step('Real-browser end-to-end journeys', () => {
		const jArgs = ['scripts/verify-journeys.mjs'];
		if (typeof args.journey === 'string') jArgs.push(`--journey=${args.journey}`);
		if (args.mobile) jArgs.push('--mobile');
		runNode(jArgs);
	});
}

if (want.bench) {
	await step('Multi-year scale benchmark (1y, 3y)', () => {
		runNode(['scripts/bench-app.mjs', '--quick']);
	});
}

console.log('\nAll requested agent checks passed.');
