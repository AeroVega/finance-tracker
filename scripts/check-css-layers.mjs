// Enforces the stacking scale in design-system.css: every z-index is a --z-* token,
// and the tokens are declared in strictly increasing order with unique values.
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const files = [
	...readdirSync(root).filter(name => name.endsWith('.css')),
	...readdirSync(join(root, 'components')).filter(name => name.endsWith('.css')).map(name => `components/${name}`),
];
const errors = [];

const tokens = [...readFileSync(join(root, 'design-system.css'), 'utf8').matchAll(/(--z-[\w-]+):\s*(-?\d+);/g)]
	.map(([, name, value]) => [name, Number(value)]);
for (let i = 1; i < tokens.length; i++) {
	if (tokens[i][1] <= tokens[i - 1][1]) {
		errors.push(`design-system.css: ${tokens[i][0]} (${tokens[i][1]}) must be greater than ${tokens[i - 1][0]} (${tokens[i - 1][1]})`);
	}
}
const known = new Set(tokens.map(([name]) => name));

for (const file of files) {
	const text = readFileSync(join(root, file), 'utf8');
	for (const [line, source] of text.split('\n').entries()) {
		for (const [, value] of source.matchAll(/(?<![\w-])z-index:\s*([^;}]+)/g)) {
			const token = /^var\((--z-[\w-]+)\)$/.exec(value.trim())?.[1];
			if (!token) errors.push(`${file}:${line + 1}: z-index must be a --z-* token, found "${value.trim()}"`);
			else if (!known.has(token)) errors.push(`${file}:${line + 1}: ${token} is not declared in design-system.css`);
		}
	}
}

if (errors.length) {
	console.error(errors.join('\n'));
	process.exit(1);
}
console.log(`CSS stacking scale passed: ${tokens.length} layers, ${files.length} stylesheets.`);
