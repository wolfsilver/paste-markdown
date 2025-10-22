//@ts-check

'use strict';

import path from 'path';
import webpack from 'webpack';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**@type {import('webpack').Configuration}*/
const config = {
	// mode: 'none', // this leaves the source code as close as possible to the original (when packaging we set this to 'production')
	target: 'webworker', // vscode extensions run in webworker context for VS Code web

	entry: './src/extension.ts', // the entry point of this extension
	output: {
		// the bundle is stored in the 'out/web' folder
		path: path.resolve(__dirname, 'out', 'web'),
		filename: 'extension.js',
		libraryTarget: 'commonjs2',
		devtoolModuleFilenameTemplate: '../../[resource-path]'
	},
	resolve: {
		// support reading TypeScript and JavaScript files
		mainFields: ['browser', 'module', 'main'], // look for `browser` entry point in imported node modules
		extensions: ['.ts', '.js'],
		alias: {
			// provides alternate implementation for node module and source files
		},
		fallback: {
			// Webpack 5 no longer polyfills Node.js core modules automatically.
			// Since VS Code web doesn't support Node.js modules, we need to provide alternatives
			"path": false, // We'll handle this in our code
			"fs": false,
			"crypto": false,
			"stream": false,
			"util": false,
			"buffer": false,
			"process": false
		}
	},
	module: {
		rules: [
			{
				test: /\.ts$/,
				exclude: /node_modules/,
				use: [
					{
						loader: 'ts-loader'
					}
				]
			}
		]
	},
	externals: {
		vscode: 'commonjs vscode' // the vscode-module is created on-the-fly and must be excluded. Add other modules that cannot be webpack'ed
	},
	performance: {
		hints: false
	},
	devtool: 'nosources-source-map', // create a source map that points to the original source file
	infrastructureLogging: {
		level: "log", // enables logging required for problem matchers
	},
};

export default config;