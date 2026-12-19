// Provider telemetry containers whose entire subtree is protocol metadata, never answer or
// tool text. The generic streaming walkers must not descend into them: nested strings like
// `usage_evidence.input.source = "reported"` or Gemini `usageMetadata.serviceTier` would
// otherwise be classified as content and filled with buffered answer text (or have buffered
// answer text spliced into them). Skip the whole subtree, not just direct string values,
// because these containers hold nested metadata objects.
const OPAQUE_METADATA_SUBTREES = new Set([
  "usage",
  "usageMetadata",
  "usage_metadata",
  "usage_evidence",
  "usageEvidence",
]);

export function isOpaqueMetadataSubtree(key: string): boolean {
  return OPAQUE_METADATA_SUBTREES.has(key);
}
