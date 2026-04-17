const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

// Block backend - it uses Node.js (path, fs, dotenv) which React Native doesn't support.
config.resolver = {
  ...config.resolver,
  blockList: [
    /[\/\\]backend[\/\\]/,
    ...(config.resolver?.blockList || []),
  ],
};

// Use more workers for faster bundle builds (helps with slow QR → Expo Go load)
const os = require('os');
config.maxWorkers = Math.min(os.availableParallelism?.() ?? os.cpus().length, 8);

module.exports = config;
