/* eslint-disable */
// Unit tests for the shared packages (config, errors, service bootstrap,
// Kafka client config). Nx infers the `test` target from this file.
module.exports = {
  displayName: 'shared',
  preset: '../jest.preset.js',
  testEnvironment: 'node',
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
  // Integration tests (*.int.spec.ts) need Docker; see jest.int.config.js.
  testPathIgnorePatterns: ['/node_modules/', '\\.int\\.spec\\.ts
};
],
};
