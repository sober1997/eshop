// Type-checks every backend project and the shared packages with tsc.
// The workspace tsconfigs are set up for Nx builds (composite, declaration
// output), so those options are switched off here: this only checks types.
import { spawnSync } from 'node:child_process';

const projects = [
  'packages/tsconfig.json',
  'apps/auth-service/tsconfig.app.json',
  'apps/product-service/tsconfig.app.json',
  'apps/order-service/tsconfig.app.json',
  'apps/api-gateway/tsconfig.app.json',
  'apps/analytics-service/tsconfig.app.json',
  'apps/notification-service/tsconfig.app.json',
  'apps/payment-service/tsconfig.app.json',
  'apps/realtime-service/tsconfig.app.json',
];

const checkOnly = [
  '--noEmit',
  '--composite',
  'false',
  '--incremental',
  'false',
  '--declaration',
  'false',
  '--declarationMap',
  'false',
  '--emitDeclarationOnly',
  'false',
];

let failed = false;
for (const project of projects) {
  process.stdout.write(`typecheck ${project}\n`);
  const result = spawnSync('npx', ['tsc', '-p', project, ...checkOnly], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) failed = true;
}
process.exit(failed ? 1 : 0);
