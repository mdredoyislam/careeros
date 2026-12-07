module.exports = {
  rootDir: '.', testRegex: '.e2e-spec.ts$', moduleFileExtensions: ['js', 'json', 'ts'],
  transform: { '^.+\\.ts$': 'ts-jest' }, testEnvironment: 'node', testTimeout: 30000,
};
