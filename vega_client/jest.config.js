const transform = { '^.+\\.[jt]sx?$': 'babel-jest' };

module.exports = {
  projects: [
    {
      displayName: 'units',
      testEnvironment: 'node',
      roots: ['<rootDir>/test'],
      testMatch: ['**/*.test.ts'],
      transform,
    },
    // Renders the real screens, with Vega's native modules replaced by mocks.
    {
      displayName: 'screens',
      preset: 'react-native',
      roots: ['<rootDir>/test'],
      testMatch: ['**/*.test.tsx'],
      transformIgnorePatterns: ['node_modules/(?!(@react-native|react-native|@amazon-devices)/)'],
    },
  ],
};
