// Stub for HA's <ha-mermaid-diagram> — see build-scripts/stubs.cjs.
//
// ha-markdown loads the element on demand when rendered markdown contains a `mermaid` code
// block, and the element is the only module that reaches the mermaid package. It has no
// value export its consumers use; registering an empty element is the whole stub. The
// diagram source stays unrendered.

import { reportStubbed } from "./stub-report";

class StubbedMermaidDiagram extends HTMLElement {
  public connectedCallback(): void {
    reportStubbed("mermaid diagrams", "drawing a Mermaid diagram in markdown");
  }
}

if (!customElements.get("ha-mermaid-diagram")) {
  customElements.define("ha-mermaid-diagram", StubbedMermaidDiagram);
}
