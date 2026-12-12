/* eslint-disable */
// Integration tests: run against real Redis/MongoDB/Kafka started by
// Testcontainers, so they need a Docker daemon. npm run test:integration
module.exports = {
  displayName: 'integration',
  rootDir: '..',
  preset: './jest.preset.js',
  testEnvironment: 'node',
  testMatch: ['<rootDir>/packages/**/*.int.spec.ts', '<rootDir>/apps/*/src/**/*.int.spec.ts'],
  transform: {
    '^.+\\.[tj]s$': [
      '@swc/jest',
      {
        jsc: { parser: { syntax: 'typescript' }, target: 'es2022' },
        module: { type: 'commonjs' },
      },
    ],
  },
  moduleFileExtensions: ['ts', 'js'],
  // Keep the developer's .env out of integration tests.
  setupFiles: ['<rootDir>/packages/testing/int-env.js'],
  // Pulling and starting containers takes longer than a unit test.
  testTimeout: 120000,
};
