"use client";

import { MermaidView } from "../ArtifactRenderer";
import { CardFrame } from "./ReportParts";

/**
 * Flow, sequence, or architecture diagram rendered lazily on host via
 * strict Mermaid + DOMPurify SVG sanitization.
 */
export default function Diagram({ block }) {
  const chart = String(block.chart || block.source || "").trim();
  if (!chart) return null;
  return (
    <CardFrame block={block}>
      <MermaidView source={chart} />
    </CardFrame>
  );
}
