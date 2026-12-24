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

// Registered the same way as the other element stubs: upstream declares the element's type,
// and a literal define() makes lit-analyzer ask for a second declaration here.
for (const tagName of ["ha-mermaid-diagram"]) {
  if (!customElements.get(tagName)) {
    customElements.define(tagName, class extends StubbedMermaidDiagram {});
  }
}
