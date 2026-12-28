/* Modules of the homeassistant-frontend submodule the KNX panel extends at build time.
 *
 * Unlike the stubs in stubs.cjs these are in use: each replacement imports the upstream module
 * and changes one aspect of it that has no option upstream.
 *
 * `test` is matched against the request as written in the importing upstream module. That way
 * the replacement can import the original through its `@ha/` path without being redirected to
 * itself. If upstream changes the import, the override is silently not applied anymore, so each
 * one needs a test for the upstream import - see src/overrides/sort-filter.test.ts.
 */

const path = require("path");
const paths = require("./paths.cjs");

/** @type {{ why: string, test: RegExp, replacement: string }[]} */
const overrides = [
  {
    why: "ha-data-table copies all rows to a worker and back for sorting, even if they are sorted already.",
    test: /^\.\/sort-filter$/,
    replacement: path.resolve(paths.root_dir, "src/overrides/sort-filter.ts"),
  },
];

/** `[{ test, replacement }]` for rspack's NormalModuleReplacementPlugin. */
module.exports.moduleReplacements = () =>
  overrides.map(({ test, replacement }) => ({ test, replacement }));
