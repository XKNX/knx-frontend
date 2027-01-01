// Stub for HA's data/integration_collections — see build-scripts/stubs.cjs.
//
// The real module imports a list of "featured" and "Works with Home Assistant" domains
// that upstream downloads from home-assistant.io on every build. Only the add-integration
// dialog uses it, to offer those two collections for browsing. With no collections the
// dialog offers none, so the name of one is only asked for if that stops being true.

import { reportStubbed } from "./stub-report";

export const INTEGRATION_COLLECTIONS: Record<string, { icon: string; domains: string[] }> = {};

export const integrationCollectionName = (): string => {
  reportStubbed("integration collections", "browsing featured integrations");
  return "";
};
