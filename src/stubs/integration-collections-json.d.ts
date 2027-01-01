// The KNX build replaces HA's data/integration_collections with a stub (see
// build-scripts/stubs.cjs) and never generates the JSON file the real module imports.
// tsc still type-checks the real module, so this stands in for the missing file.
declare module "*/build/integration_collections.json" {
  const collections: { featured: string[]; wwha: string[] };
  export default collections;
}
