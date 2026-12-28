const fs = require("fs");
const { existsSync } = fs;
const path = require("path");
const rspack = require("@rspack/core");
const browserslist = require("browserslist");
// eslint-disable-next-line @typescript-eslint/naming-convention
const { RsdoctorRspackPlugin } = require("@rsdoctor/rspack-plugin");
// eslint-disable-next-line @typescript-eslint/naming-convention
const { StatsWriterPlugin } = require("webpack-stats-plugin");
const filterStats = require("@bundle-stats/plugin-webpack-filter");
// eslint-disable-next-line @typescript-eslint/naming-convention
const TerserPlugin = require("terser-webpack-plugin");
const { WebpackManifestPlugin } = require("rspack-manifest-plugin");
const log = require("fancy-log");
// eslint-disable-next-line @typescript-eslint/naming-convention
const SafeWebpackBar = require("./safe-webpackbar.cjs");
const paths = require("./paths.cjs");
const bundle = require("./bundle.cjs");
const overrides = require("./overrides.cjs");
const stubs = require("./stubs.cjs");

class LogStartCompilePlugin {
  ignoredFirst = false;

  apply(compiler) {
    compiler.hooks.beforeCompile.tap("LogStartCompilePlugin", () => {
      if (!this.ignoredFirst) {
        this.ignoredFirst = true;
        return;
      }
      log("Changes detected. Starting compilation");
    });
  }
}

// Resolve @home-assistant/components entry points to their sources, so the package
// needs no build step. The entry points are read from the "ha-source" export
// condition of the package; subpath patterns are expanded for every element,
// i.e. every directory with a global.ts, like "card".
const COMPONENTS_PACKAGE_DIR = path.join(
  paths.root_dir,
  "homeassistant-frontend",
  "packages",
  "components",
);
const COMPONENTS_SRC_DIR = path.join(COMPONENTS_PACKAGE_DIR, "src", "components");
const componentElements = fs
  .readdirSync(COMPONENTS_SRC_DIR, { recursive: true })
  .filter((file) => path.basename(file) === "global.ts")
  .map((file) => path.dirname(file).split(path.sep).join("/"));
const componentsSourceAliases = Object.fromEntries(
  Object.entries(require(path.join(COMPONENTS_PACKAGE_DIR, "package.json")).exports)
    .filter(([, target]) => target["ha-source"])
    .flatMap(([subpath, target]) =>
      (subpath.includes("*") ? componentElements : [undefined]).map((name) => [
        `${path.posix.join("@home-assistant/components", name ? subpath.replaceAll("*", name) : subpath)}$`,
        path.join(
          COMPONENTS_PACKAGE_DIR,
          name ? target["ha-source"].replaceAll("*", name) : target["ha-source"],
        ),
      ]),
    ),
);

// Directory of the babel-loader cache. Defaults to babel-loader's own location under
// node_modules/.cache. Set BABEL_CACHE_DIR to use another directory or to "false" to disable it.
// Local entries are never pruned: every pnpm-lock.yaml change invalidates all entries and adds a new
// transpile of both bundles. Delete node_modules/.cache/babel-loader to reclaim the space.
const babelCacheDirectory = () => {
  const dir = process.env.BABEL_CACHE_DIR;
  return dir === "false" ? false : dir || true;
};

const createRspackConfig = ({
  entry,
  outputPath,
  publicPath,
  defineOverlay,
  isProdBuild,
  latestBuild,
  isStatsBuild,
  dontHash,
}) => {
  if (!dontHash) {
    dontHash = new Set();
  }
  const ignorePackages = bundle.ignorePackages({ latestBuild });
  const babelCacheIdentifier = bundle.babelCacheIdentifier({ latestBuild });
  // pnpm links node_modules/lit-html into its store; rspack compares real paths
  const litHtmlRoot = fs.realpathSync(path.resolve(__dirname, "../node_modules/lit-html"));
  const litHtmlDevelopmentRoot = path.join(litHtmlRoot, "development");
  const litDisableDevModeLoader = path.join(__dirname, "lit-disable-dev-mode-loader.cjs");
  return {
    mode: isProdBuild ? "production" : "development",
    target: `browserslist:${latestBuild ? "modern" : "legacy"}`,
    // For production, generate source maps for accurate stack traces without shipping the
    // source itself. "cheap-module-source-map" would embed `sourcesContent` — the full
    // pre-minification source of every module, HA frontend and node_modules alike — which was
    // ~2/3 of the published wheel. `devtoolModuleFilenameTemplate` below points at GitHub
    // instead. For development, generate "cheap" versions that map to original line numbers.
    devtool: isProdBuild ? "nosources-source-map" : "eval-cheap-module-source-map",
    entry,
    node: false,
    module: {
      rules: [
        {
          test: /\.m?js$|\.ts$/,
          exclude: /node_modules[\\/]core-js/,
          use: (info) =>
            [
              {
                loader: "babel-loader",
                options: {
                  ...bundle.babelOptions({ latestBuild, sw: info.issuerLayer === "sw" }),
                  cacheDirectory: babelCacheDirectory(),
                  cacheIdentifier: babelCacheIdentifier,
                  cacheCompression: false,
                },
              },
              // Minify lit html/svg/css tagged template literals for production.
              // Must run after swc (TS/decorators stripped, but templates kept at
              // ES2021) and before babel — otherwise the legacy build lowers
              // html`` to _taggedTemplateLiteral() calls that can no longer be
              // matched, leaving legacy templates unminified.
              isProdBuild && {
                loader: path.join(__dirname, "minify-template-literals-loader.cjs"),
                options: {
                  browserslistEnv: latestBuild ? "modern" : "legacy",
                },
              },
              !latestBuild &&
                info.resource.startsWith(`${litHtmlDevelopmentRoot}${path.sep}`) && {
                  loader: litDisableDevModeLoader,
                },
              {
                loader: "builtin:swc-loader",
                options: bundle.swcOptions(),
              },
            ].filter(Boolean),
          resolve: {
            fullySpecified: false,
          },
        },
        {
          test: /\.css$/,
          type: "asset/source",
          // Imported stylesheets skip the minifier that compiles css``
          // templates, so legacy builds compile logical properties and :is()
          // here
          use: latestBuild
            ? []
            : [
                {
                  loader: "builtin:lightningcss-loader",
                  options: {
                    targets: browserslist.loadConfig({
                      path: paths.root_dir,
                      env: "legacy",
                    }),
                    // Keep rgba() instead of #rrggbbaa, see
                    // minify-template-literals-loader.cjs
                    include: { hexAlphaColors: true },
                  },
                },
              ],
        },
      ],
    },
    optimization: {
      minimizer: [
        new TerserPlugin({
          parallel: true,
          extractComments: true,
          terserOptions: bundle.terserOptions({ latestBuild }),
        }),
      ],
      moduleIds: isProdBuild && !isStatsBuild ? "deterministic" : "named",
      chunkIds: isProdBuild && !isStatsBuild ? "deterministic" : "named",
      splitChunks: {
        // Disable splitting for web workers with ESM output
        // Imports of external chunks are broken
        chunks: latestBuild
          ? (chunk) => !chunk.canBeInitial() && !/^.+-worker$/.test(chunk.name)
          : undefined,
      },
    },
    plugins: [
      new SafeWebpackBar({ fancy: !isProdBuild }),
      new WebpackManifestPlugin({
        // Only include the JS of entrypoints
        filter: (file) => file.isInitial && !file.name.endsWith(".map"),
      }),
      // Babel can miscompile Lit's pre-minified runtime when lowering it for
      // the legacy targets. Compile lit-html from its development sources for
      // legacy builds, then let the normal production minifier handle the
      // final bundle.
      !latestBuild &&
        new rspack.NormalModuleReplacementPlugin(
          /^(?:lit-html(?:\/.*)?|\.{1,2}\/.*\.js)$/,
          (resource) => {
            if (resource.request === "lit-html") {
              resource.request = path.join(litHtmlDevelopmentRoot, "lit-html.js");
              return;
            }
            if (resource.request.startsWith("lit-html/")) {
              if (resource.request.startsWith("lit-html/development/")) {
                return;
              }
              resource.request = path.join(
                litHtmlDevelopmentRoot,
                resource.request.slice("lit-html/".length),
              );
              return;
            }
            if (
              resource.context.startsWith(`${litHtmlRoot}${path.sep}`) &&
              resource.context !== litHtmlDevelopmentRoot &&
              !resource.context.startsWith(`${litHtmlDevelopmentRoot}${path.sep}`)
            ) {
              resource.request = path.join(
                litHtmlDevelopmentRoot,
                path.relative(litHtmlRoot, path.resolve(resource.context, resource.request)),
              );
            }
          },
        ),
      new rspack.DefinePlugin(bundle.definedVars({ isProdBuild, latestBuild, defineOverlay })),
      new rspack.IgnorePlugin({
        checkResource(resource, context) {
          // Only use ignore to intercept imports that we don't control
          // inside node_module dependencies.
          if (
            !context.includes("/node_modules/") ||
            // calling define.amd will call require("!!webpack amd options")
            resource.startsWith("!!webpack") ||
            // loaded by webpack dev server but doesn't exist.
            resource === "webpack/hot" ||
            resource.startsWith("@swc/helpers")
          ) {
            return false;
          }
          let fullPath;
          try {
            fullPath = resource.startsWith(".")
              ? path.resolve(context, resource)
              : require.resolve(resource);
          } catch (err) {
            console.error("Error in Home Assistant ignore plugin", resource, context);
            throw err;
          }

          return ignorePackages.some((toIgnorePath) => fullPath.startsWith(toIgnorePath));
        },
      }),
      // Modules the KNX panel does not need, swapped for a stub that says so out loud.
      // The list, and what to do when one of them turns out to be needed after all, is in
      // build-scripts/stubs.cjs.
      ...stubs
        .moduleReplacements()
        .map(
          ({ test, replacement }) => new rspack.NormalModuleReplacementPlugin(test, replacement),
        ),
      // Upstream modules the KNX panel extends, see build-scripts/overrides.cjs.
      ...overrides
        .moduleReplacements()
        .map(
          ({ test, replacement }) => new rspack.NormalModuleReplacementPlugin(test, replacement),
        ),
      // core-js ships a Node-only helper that evaluates
      // `Function('return require("...")')()` when its runtime environment
      // detection mis-classifies the page as Node. That produces a
      // ReferenceError in any browser. Since browser
      // bundles never need to access Node built-in modules, replace it with
      // a CommonJS no-op stub matching the helper's API (returns undefined).
      new rspack.NormalModuleReplacementPlugin(
        /core-js[\\/]internals[\\/]get-built-in-node-module(?:\.js)?$/,
        path.resolve(__dirname, "get-built-in-node-module-shim.cjs"),
      ),
      !isProdBuild && new LogStartCompilePlugin(),
      isProdBuild &&
        isStatsBuild &&
        new RsdoctorRspackPlugin({
          reportDir: path.join(paths.build_dir, "rsdoctor"),
          features: ["plugins", "bundle"],
          supports: {
            generateTileGraph: true,
          },
        }),
    ].filter(Boolean),
    resolve: {
      extensions: [".ts", ".js", ".json"],
      alias: {
        ...componentsSourceAliases,
        // elkjs isn't installed (see pnpm-workspace.yaml), so Mermaid's ELK
        // layout chunk gets an empty module
        "elkjs/lib/elk.bundled.js": false,
        "lit/static-html$": "lit/static-html.js",
        "lit/decorators$": "lit/decorators.js",
        "lit/directive$": "lit/directive.js",
        "lit/directives/until$": "lit/directives/until.js",
        "lit/directives/ref$": "lit/directives/ref.js",
        "lit/directives/class-map$": "lit/directives/class-map.js",
        "lit/directives/style-map$": "lit/directives/style-map.js",
        "lit/directives/if-defined$": "lit/directives/if-defined.js",
        "lit/directives/guard$": "lit/directives/guard.js",
        "lit/directives/cache$": "lit/directives/cache.js",
        "lit/directives/join$": "lit/directives/join.js",
        "lit/directives/repeat$": "lit/directives/repeat.js",
        "lit/directives/live$": "lit/directives/live.js",
        "lit/directives/keyed$": latestBuild
          ? "lit/directives/keyed.js"
          : path.resolve(__dirname, "../homeassistant-frontend/src/common/lit/keyed-es5.ts"),
        "lit/directives/map$": "lit/directives/map.js",
        "lit/polyfill-support$": "lit/polyfill-support.js",
        "@lit-labs/virtualizer/layouts/grid": "@lit-labs/virtualizer/layouts/grid.js",
        "@lit-labs/observers/resize-controller": "@lit-labs/observers/resize-controller.js",
        "@formatjs/intl-durationformat/should-polyfill$":
          "@formatjs/intl-durationformat/should-polyfill.js",
        "@formatjs/intl-durationformat/polyfill-force$":
          "@formatjs/intl-durationformat/polyfill-force.js",
        "@formatjs/intl-datetimeformat/should-polyfill":
          "@formatjs/intl-datetimeformat/should-polyfill.js",
        "@formatjs/intl-datetimeformat/polyfill-force":
          "@formatjs/intl-datetimeformat/polyfill-force.js",
        "@formatjs/intl-displaynames/should-polyfill":
          "@formatjs/intl-displaynames/should-polyfill.js",
        "@formatjs/intl-displaynames/polyfill-force":
          "@formatjs/intl-displaynames/polyfill-force.js",
        "@formatjs/intl-getcanonicallocales/should-polyfill":
          "@formatjs/intl-getcanonicallocales/should-polyfill.js",
        "@formatjs/intl-getcanonicallocales/polyfill-force":
          "@formatjs/intl-getcanonicallocales/polyfill-force.js",
        "@formatjs/intl-listformat/should-polyfill": "@formatjs/intl-listformat/should-polyfill.js",
        "@formatjs/intl-listformat/polyfill-force": "@formatjs/intl-listformat/polyfill-force.js",
        "@formatjs/intl-locale/should-polyfill": "@formatjs/intl-locale/should-polyfill.js",
        "@formatjs/intl-locale/polyfill-force": "@formatjs/intl-locale/polyfill-force.js",
        "@formatjs/intl-numberformat/should-polyfill":
          "@formatjs/intl-numberformat/should-polyfill.js",
        "@formatjs/intl-numberformat/polyfill-force":
          "@formatjs/intl-numberformat/polyfill-force.js",
        "@formatjs/intl-pluralrules/should-polyfill":
          "@formatjs/intl-pluralrules/should-polyfill.js",
        "@formatjs/intl-pluralrules/polyfill-force": "@formatjs/intl-pluralrules/polyfill-force.js",
        "@formatjs/intl-relativetimeformat/should-polyfill":
          "@formatjs/intl-relativetimeformat/should-polyfill.js",
        "@formatjs/intl-relativetimeformat/polyfill-force":
          "@formatjs/intl-relativetimeformat/polyfill-force.js",
      },
      tsConfig: path.resolve(paths.root_dir, "tsconfig.json"),
    },
    output: {
      module: latestBuild,
      filename: ({ chunk }) =>
        !isProdBuild || isStatsBuild || dontHash.has(chunk.name)
          ? "[name].dev.js"
          : "[name].[contenthash].js",
      chunkFilename: isProdBuild && !isStatsBuild ? "[name].[contenthash].js" : "[name].js",
      assetModuleFilename: isProdBuild && !isStatsBuild ? "[id].[contenthash][ext]" : "[id][ext]",
      crossOriginLoading: "use-credentials",
      hashFunction: "xxhash64",
      path: outputPath,
      publicPath,
      // To silence warning in worker plugin
      globalObject: "self",
      // Production source maps carry no sources, so point them elsewhere. This repo has two
      // source roots: its own `src/` on XKNX/knx-frontend, and the homeassistant-frontend
      // submodule, whose files live on home-assistant/frontend at the pinned commit (GitHub
      // raw does not serve submodule contents, so they must NOT be addressed under this repo).
      // Everything else — dependencies, generated files — gets a relative URL under a
      // non-existent top directory: a clean source tree in dev tools, which stay happy getting
      // 404s from valid requests.
      ...Object.fromEntries(
        ["", "Fallback"].map((v) => [
          `devtool${v}ModuleFilenameTemplate`,
          isProdBuild
            ? (info) => {
                const unknown = () => `/unknown${path.resolve("/", info.resourcePath)}`;
                if (!path.isAbsolute(info.absoluteResourcePath) || !existsSync(info.resourcePath)) {
                  return unknown();
                }
                const submodulePrefix = "./homeassistant-frontend/";
                if (info.resourcePath.startsWith(`${submodulePrefix}src/`)) {
                  const haURL = bundle.haSourceMapURL();
                  return haURL
                    ? new URL(info.resourcePath.slice(submodulePrefix.length), haURL).href
                    : unknown();
                }
                if (info.resourcePath.startsWith("./src/")) {
                  return new URL(info.resourcePath, bundle.sourceMapURL()).href;
                }
                return unknown();
              }
            : undefined,
        ]),
      ),
    },
    experiments: {
      outputModule: true,
      topLevelAwait: true,
    },
  };
};

const createKNXConfig = ({ isProdBuild, latestBuild }) =>
  createRspackConfig(bundle.config.knx({ isProdBuild, latestBuild }));

module.exports = {
  createKNXConfig,
  createRspackConfig,
};
