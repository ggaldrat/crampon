// The test set bench (chat.bench.ts): kept out of the unit tests.
const base = require('../jest.config');

module.exports = {
  ...base,
  rootDir: '..',
  collectCoverage: false,
  coverageThreshold: undefined,
  testMatch: ['<rootDir>/crampon-tests/*.bench.ts'],
};
