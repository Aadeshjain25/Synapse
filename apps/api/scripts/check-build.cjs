// Fails the build if the entry point isn't where Render starts it
// (node dist/main). A stray .ts file outside src/ moves it to dist/src/.
const { existsSync } = require('node:fs');
if (!existsSync(`${__dirname}/../dist/main.js`)) {
  console.error('Build output is missing dist/main.js (check tsconfig.build.json excludes).');
  process.exit(1);
}
