const path = require('path');
const webpack = require('webpack');
const HtmlWebpackPlugin = require('html-webpack-plugin');
const { readEnvFile, buildVariable } = require('./scripts/buildEnv');

const envFile = readEnvFile(path.join(__dirname, '.env'));

// Production build, except for the watch mode of `npm run dev`
module.exports = (_env, argv) => ({
  mode: argv.watch ? 'development' : 'production',
  entry: './src/renderer/index.tsx',
  target: 'electron-renderer',
  devtool: 'source-map',
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        use: 'ts-loader',
        exclude: /node_modules/,
      },
      {
        test: /\.css$/,
        use: ['style-loader', 'css-loader'],
      },
      {
        test: /\.(woff|woff2|ttf|eot)$/,
        type: 'asset/inline', // Embed fonts as data URLs (base64)
      },
      {
        test: /\.png$/, // Images of the Leaflet styles
        type: 'asset/inline',
      },
    ],
  },
  resolve: {
    extensions: ['.tsx', '.ts', '.js'],
  },
  output: {
    filename: 'renderer.js',
    path: path.resolve(__dirname, 'dist/renderer'),
  },
  plugins: [
    // CARTO basemap key, from the environment at build time (GitHub secret in CI), else .env
    new webpack.DefinePlugin({
      __CARTO_API_KEY__: JSON.stringify(buildVariable('CARTO_API_KEY', process.env, envFile)),
    }),
    new HtmlWebpackPlugin({
      template: './src/renderer/index.html',
    }),
  ],
});
