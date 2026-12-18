import * as fs from 'fs';
import * as path from 'path';
import { spawnSync } from 'child_process';
import type { ForgeConfig } from '@electron-forge/shared-types';
import { MakerSquirrel } from '@electron-forge/maker-squirrel';
import { MakerZIP } from '@electron-forge/maker-zip';
import { MakerDeb } from '@electron-forge/maker-deb';
import { MakerRpm } from '@electron-forge/maker-rpm';
import { AutoUnpackNativesPlugin } from '@electron-forge/plugin-auto-unpack-natives';
import { WebpackPlugin } from '@electron-forge/plugin-webpack';
import { FusesPlugin } from '@electron-forge/plugin-fuses';
import { FuseV1Options, FuseVersion } from '@electron/fuses';

import { mainConfig } from './webpack.main.config';
import { rendererConfig } from './webpack.renderer.config';

// The native audio engine (native/bin/drum-engine.exe) is git-ignored and built on demand. Before
// package/make, prePackage rebuilds it on Windows when the Zig toolchain is in tools/zig, then
// ships it when present (main finds it in process.resourcesPath). Without it the app packages
// fine and the native audio modes show as "not built".
const NATIVE_ENGINE = path.join(__dirname, 'native', 'bin', 'drum-engine.exe');
const ZIG = path.join(__dirname, 'tools', 'zig', 'zig.exe');
// Windows packages only: a stale .exe must never ship in a macOS or Linux build.
const engineResources = (platform: string = process.platform): string[] =>
  platform === 'win32' && fs.existsSync(NATIVE_ENGINE) ? [NATIVE_ENGINE] : [];

function buildNativeEngine(): void {
  if (process.platform !== 'win32') {
    console.warn('[native-audio] Not building on Windows: packaging without the native audio engine.');
    return;
  }
  if (!fs.existsSync(ZIG)) {
    console.warn(
      `[native-audio] tools/zig not found: ${fs.existsSync(NATIVE_ENGINE) ? 'shipping the existing' : 'packaging without the'} ` +
        'native audio engine. See "Native audio engine" in README.md.',
    );
    return;
  }
  const result = spawnSync(process.execPath, [path.join(__dirname, 'scripts', 'build-engine.mjs')], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error('npm run build:engine failed; fix it or remove tools/zig to package without it.');
}

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    extraResource: engineResources(),
    name: 'DrumCompanion',
    // Forge picks icon.ico on Windows and icon.png elsewhere (scripts/make-icon.py draws them).
    icon: 'assets/icon',
  },
  rebuildConfig: {},
  hooks: {
    prePackage: async (forgeConfig, platform) => {
      if (platform === 'win32') buildNativeEngine();
      forgeConfig.packagerConfig.extraResource = engineResources(platform);
    },
  },
  makers: [
    new MakerSquirrel({ setupIcon: 'assets/icon.ico' }),
    new MakerZIP({}, ['darwin']),
    new MakerRpm({ options: { icon: 'assets/icon.png' } }),
    new MakerDeb({ options: { icon: 'assets/icon.png' } }),
  ],
  plugins: [
    new AutoUnpackNativesPlugin({}),
    new WebpackPlugin({
      mainConfig,
      // Forge's default dev CSP falls back to default-src 'self' for connect-src, which blocks
      // fetch('kit://…') sample loading (and the Google Fonts stylesheet in main.css).
      devContentSecurityPolicy: [
        "default-src 'self' 'unsafe-inline' data:",
        "script-src 'self' 'unsafe-eval' 'unsafe-inline' data:",
        "connect-src 'self' kit:",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "font-src 'self' data: https://fonts.gstatic.com",
      ].join('; '),
      renderer: {
        config: rendererConfig,
        entryPoints: [
          {
            html: './src/renderer/index.html',
            js: './src/renderer/renderer.ts',
            name: 'main_window',
            preload: {
              js: './src/main/preload.ts',
            },
          },
        ],
      },
    }),
    // Fuses are used to enable/disable various Electron functionality
    // at package time, before code signing the application
    new FusesPlugin({
      version: FuseVersion.V1,
      [FuseV1Options.RunAsNode]: false,
      [FuseV1Options.EnableCookieEncryption]: true,
      [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
      [FuseV1Options.EnableNodeCliInspectArguments]: false,
      [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
      [FuseV1Options.OnlyLoadAppFromAsar]: true,
    }),
  ],
};

export default config;
