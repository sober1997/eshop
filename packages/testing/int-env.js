// Runs before each integration test file. Integration tests configure
// every connection themselves (containers they start); a developer's .env
// must not fill in what a test forgot, or a test could reach a real
// database or broker. dotenv/config reads this file instead, which holds
// nothing.
const { join } = require('node:path');

process.env.DOTENV_CONFIG_PATH = join(__dirname, 'integration.env');
process.env.DOTENV_CONFIG_QUIET = 'true';
