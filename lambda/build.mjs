/**
 * build.mjs
 *
 * Bundles ALL Lambda handlers into individual files and zips them for AWS upload.
 *
 * Handlers:
 *   handler.ts              → dist/handler.js          (SQS email worker)
 *   weekly-summary.handler.ts → dist/weekly-summary.js  (EventBridge weekly digest)
 *
 * Usage:
 *   node build.mjs
 *
 * Upload instructions per Lambda:
 *
 *   expense-tracker-email-worker (SQS):
 *     aws lambda update-function-code \
 *       --function-name expense-tracker-email-worker \
 *       --zip-file fileb://dist/lambda.zip
 *     Handler: handler.handler
 *
 *   expense-tracker-weekly-summary (EventBridge):
 *     aws lambda update-function-code \
 *       --function-name expense-tracker-weekly-summary \
 *       --zip-file fileb://dist/weekly-summary.zip
 *     Handler: weekly-summary.handler
 */

import esbuild from 'esbuild';
import { mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const distDir   = resolve(__dirname, 'dist');

mkdirSync(distDir, { recursive: true });

// ── Helper: zip a single file ─────────────────────────────────────────────────
function zipFile(jsFile, zipFile) {
  try {
    if (process.platform === 'win32') {
      execSync(
        `powershell -Command "Compress-Archive -Force -Path '${jsFile}' -DestinationPath '${zipFile}'"`,
      );
    } else {
      const base = jsFile.split('/').pop();
      execSync(`cd "${distDir}" && zip -r ${zipFile} ${base}`);
    }
    console.log(`✅ Created ${zipFile}`);
  } catch (err) {
    console.warn(`⚠️  Could not create zip automatically: ${err.message}`);
    console.warn('   Manually zip the .js file and upload to AWS.');
  }
}

// ── 1. Bundle handler.ts (SQS email worker) ───────────────────────────────────
console.log('\n🔨 [1/2] Bundling handler.ts (SQS email worker)...');

await esbuild.build({
  entryPoints: [resolve(__dirname, 'src/handler.ts')],
  bundle:      true,
  platform:    'node',
  target:      'node20',
  format:      'cjs',       // nodemailer uses require() internally
  outfile:     resolve(distDir, 'handler.js'),
  external:    [],
  minify:      false,
  sourcemap:   false,
  logLevel:    'info',
});

console.log('✅ dist/handler.js written');
console.log('📦 Zipping handler.js...');
zipFile(resolve(distDir, 'handler.js'), resolve(distDir, 'lambda.zip'));

// ── 2. Bundle weekly-summary.handler.ts (EventBridge) ────────────────────────
console.log('\n🔨 [2/2] Bundling weekly-summary.handler.ts (EventBridge weekly digest)...');

await esbuild.build({
  entryPoints: [resolve(__dirname, 'src/weekly-summary.handler.ts')],
  bundle:      true,
  platform:    'node',
  target:      'node20',
  format:      'cjs',
  outfile:     resolve(distDir, 'weekly-summary.js'),
  external:    [],
  minify:      false,
  sourcemap:   false,
  logLevel:    'info',
});

console.log('✅ dist/weekly-summary.js written');
console.log('📦 Zipping weekly-summary.js...');
zipFile(resolve(distDir, 'weekly-summary.js'), resolve(distDir, 'weekly-summary.zip'));

// ── Done ──────────────────────────────────────────────────────────────────────
console.log('\n🚀 Build complete! Zips produced:');
console.log('   dist/lambda.zip          → upload to: expense-tracker-email-worker');
console.log('                               Handler: handler.handler');
console.log('   dist/weekly-summary.zip  → upload to: expense-tracker-weekly-summary');
console.log('                               Handler: weekly-summary.handler');
console.log('\nSee docs/sns-eventbridge-setup.md for full AWS Console setup steps.');
