import path from 'path';
import type { Configuration } from 'webpack';

import { rules } from './webpack.rules';
import { plugins } from './webpack.plugins';

rules.push({
  test: /\.css$/,
  use: [{ loader: 'style-loader' }, { loader: 'css-loader' }],
});

export const rendererConfig: Configuration = {
  module: {
    rules,
  },
  plugins,
  resolve: {
    extensions: ['.js', '.ts', '.jsx', '.tsx', '.css'],
    // ts-loader emits require('three') (CommonJS -> three.cjs) while the three/examples/jsm addons
    // import the ES module build. Point both at the ES build so the bundle holds one copy of three.
    alias: { three$: path.resolve(__dirname, 'node_modules/three/build/three.module.js') },
  },
};
