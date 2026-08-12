/**
 * build.mjs
 *
 * Bundles the Lambda handler into a single file and zips it for upload to AWS.
 *
 * Usage:
 *   node build.mjs            → produces dist/handler.js + dist/lambda.zip
 *
 * The resulting lambda.zip can be uploaded directly to:
 *   AWS Console → Lambda → your function → Code → Upload from → .zip file
 *
 * Or deployed via AWS CLI:
 *   aws lambda update-function-code \
 *     --function-name expense-tracker-email-worker \
 *     --zip-file fileb://dist/lambda.zip
 */

import esbuild from 'esbuild';
import { mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

const __dirname = dirname(fileURLToPath(import.meta.url));
const distDir = resolve(__dirname, 'dist');

// ── 1. Bundle ─────────────────────────────────────────────────────────────────
// IMPORTANT: format must be 'cjs' — nodemailer is a CommonJS module that uses
// dynamic require() internally. Bundling as ESM causes:
//   "Dynamic require of 'events' is not supported"
console.log('🔨 Bundling handler with esbuild (CJS format)...');

mkdirSync(distDir, { recursive: true });

await esbuild.build({
  entryPoints: [resolve(__dirname, 'src/handler.ts')],
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',           // CJS — nodemailer uses require() internally
  outfile: resolve(distDir, 'handler.js'),
  external: [],
  minify: false,           // keep readable for CloudWatch debugging
  sourcemap: false,
  logLevel: 'info',
});

console.log('✅ Bundle written to dist/handler.js');

// ── 2. Zip ────────────────────────────────────────────────────────────────────
console.log('📦 Creating lambda.zip...');

const zipPath = resolve(distDir, 'lambda.zip');

try {
  if (process.platform === 'win32') {
    execSync(
      `powershell -Command "Compress-Archive -Force -Path '${distDir}\\handler.js' -DestinationPath '${zipPath}'"`,
    );
  } else {
    execSync(`cd "${distDir}" && zip -r lambda.zip handler.js`);
  }
  console.log(`✅ lambda.zip created at dist/lambda.zip`);
} catch (err) {
  console.warn('⚠️  Could not create zip automatically:', err.message);
  console.warn('   Manually zip dist/handler.js and upload to AWS.');
}

console.log('\n🚀 Build complete! Next steps:');
console.log('   1. Go to AWS Console → Lambda → expense-tracker-email-worker');
console.log('   2. Code tab → Upload from → .zip file → select dist/lambda.zip');
console.log('   3. Runtime settings → Handler: handler.handler');
console.log('   4. Configure env vars (see lambda/.env.example)');
console.log('   5. Add SQS trigger with Report batch item failures enabled');
