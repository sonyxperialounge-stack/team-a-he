/** @type {import('ts-jest').JestConfigWithTsJest} **/
module.exports = {
  testEnvironment: "node",
  transform: {
    "^.+.tsx?$": ["ts-jest",{}],
  },
  // .apex/ is the APEX ledger (state + baseline snapshots), not product source.
  testPathIgnorePatterns: ["/node_modules/", "/\\.apex/", "/dist/"],
};
