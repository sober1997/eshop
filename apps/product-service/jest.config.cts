/* eslint-disable */
module.exports = {
  displayName: 'product-service',
  preset: '../../jest.preset.js',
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
  // sanitize-html's parser (htmlparser2 and its DOM helpers) ships only as
  // ES modules; compile them to CommonJS like our own code.
  // Integration tests (*.int.spec.ts) need Docker; see packages/jest.int.config.js.
  testPathIgnorePatterns: ['/node_modules/', '\\.int\\.spec\\.ts$'],
  transformIgnorePatterns: [
    'node_modules/(?!(htmlparser2|domhandler|domutils|dom-serializer|domelementtype|entities)/)',
  ],
  moduleFileExtensions: ['ts', 'js', 'html'],
  coverageDirectory: 'test-output/jest/coverage',
};
