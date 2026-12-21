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

const NATIVE_ENGINE = path.join(__dirname, 'native', 'bin', 'drum-engine.exe');
const ZIG = path.join(__dirname, 'tools', 'zig', 'zig.exe');
const BUNDLED_KITS = ['avl-black-pearl', 'avl-red-zeppelin', 'avl-blonde-bop'];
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

function copyBundledKits(resourcesDir: string): void {
  for (const id of BUNDLED_KITS) {
    const from = path.join(__dirname, 'kits', id);
    if (!fs.existsSync(path.join(from, 'drumcompanion.json'))) {
      throw new Error(`Drum kit "${id}" is missing. Run "npm run fetch-kits" before packaging.`);
    }
    fs.cpSync(from, path.join(resourcesDir, 'kits', id), { recursive: true });
  }
}

const config: ForgeConfig = {
  packagerConfig: {
    asar: true,
    extraResource: engineResources(),
    name: 'DrumCompanion',
    icon: 'assets/icon',
  },
  rebuildConfig: {},
  hooks: {
    prePackage: async (forgeConfig, platform) => {
      if (platform === 'win32') buildNativeEngine();
      forgeConfig.packagerConfig.extraResource = engineResources(platform);
    },
    packageAfterCopy: async (_forgeConfig, buildPath) => copyBundledKits(path.dirname(buildPath)),
  },
  makers: [
    new MakerSquirrel({ setupIcon: 'assets/icon.ico' }),
    new MakerZIP({}, ['win32', 'darwin']),
    new MakerRpm({ options: { icon: 'assets/icon.png' } }),
    new MakerDeb({ options: { icon: 'assets/icon.png' } }),
  ],
  plugins: [
    new AutoUnpackNativesPlugin({}),
    new WebpackPlugin({
      mainConfig,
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
