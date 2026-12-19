// Writes the package.json a service's container needs: only the packages
// its webpack bundle loads at runtime, at the versions in the root
// package-lock.json.
//
//   node scripts/docker/runtime-deps.mjs dist/apps/order-service/main.js
//
// webpack bundles the workspace's own code and leaves node_modules
// packages as require() calls (externals), so those calls are exactly the
// runtime dependencies. The monorepo's root package.json also lists the
// Next.js frontends' packages and the embedding model's runtime (about
// 600 MB together), which only some images need.
import { readFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { basename, dirname } from 'node:path';

const [bundlePath] = process.argv.slice(2);
if (!bundlePath) {
  console.error('usage: runtime-deps.mjs <bundle main.js>');
  process.exit(1);
}

const bundle = readFileSync(bundlePath, 'utf8');
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));

// require("x"), require('x/sub'), import("x") with a literal specifier.
const specifiers = [
  ...bundle.matchAll(/\b(?:require|import)\(\s*["']([^"'./][^"']*)["']\s*\)/g),
].map((m) => m[1]);

const packageOf = (specifier) => {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
};

const dependencies = {};
for (const name of new Set(specifiers.map(packageOf))) {
  if (isBuiltin(name)) continue;
  const locked = lock.packages[`node_modules/${name}`];
  if (!locked) {
    console.error(`${name} is required by the bundle but not in the lockfile`);
    process.exit(1);
  }
  dependencies[name] = locked.version;
}

const sorted = Object.fromEntries(
  Object.entries(dependencies).sort(([a], [b]) => a.localeCompare(b))
);
console.log(
  JSON.stringify(
    {
      name: basename(dirname(bundlePath)),
      private: true,
      main: 'main.js',
      dependencies: sorted,
    },
    null,
    2
  )
);
