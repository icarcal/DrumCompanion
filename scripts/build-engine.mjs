import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';
const zig = join(root, 'tools', 'zig', 'zig.exe');
const src = join(root, 'native', 'engine.c');
const outDir = join(root, 'native', 'bin');
const out = join(outDir, isWin ? 'drum-engine.exe' : 'drum-engine');

function fail(msg) {
  console.error(`\nbuild:engine failed: ${msg}\n`);
  process.exit(1);
}

if (!isWin && !isMac) fail('the native engine targets Windows (WASAPI) and macOS (Core Audio) only.');
if (isWin && !existsSync(zig)) {
  fail(
    `Zig was not found at ${zig}.\n` +
      'The native engine is compiled with a local Zig toolchain that is not committed.\n' +
      'See "Native audio engine" in README.md for how to install it into tools/zig.',
  );
}

mkdirSync(outDir, { recursive: true });
const flags = ['-O2', '-Wall', '-Wextra', '-Wno-unused-function', '-DNDEBUG'];
const [compiler, args] = isWin
  ? [zig, ['cc', '-std=c11', ...flags, '-target', 'x86_64-windows-gnu', src, '-o', out, '-lole32']]
  : ['clang', ['-std=gnu11', ...flags, '-ffp-contract=off', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=12.0',
      src, '-o', out, '-lpthread', '-lm']];
console.log(`> ${[isWin ? 'zig' : compiler, ...args].join(' ')}`);
const t0 = Date.now();
const build = spawnSync(compiler, args, { stdio: 'inherit', cwd: root });
if (build.error) fail(`could not run ${compiler}: ${build.error.message}`);
if (build.status !== 0) fail(`the compiler exited with code ${build.status}.`);
console.log(`built ${out} in ${((Date.now() - t0) / 1000).toFixed(1)} s\n`);

console.log(`> drum-engine --selftest`);
const test = spawnSync(out, ['--selftest'], { stdio: 'inherit' });
if (test.error) fail(`could not run the self-test: ${test.error.message}`);
if (test.status !== 0) fail(`self-test failed (exit code ${test.status}).`);
