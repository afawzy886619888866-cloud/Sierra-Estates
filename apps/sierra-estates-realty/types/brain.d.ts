/**
 * The brain is imported as raw text (see lib/brain/index.ts). The generator
 * writes BRAIN.md at the repo root and nothing else, so this declaration is the
 * only place the app acknowledges a non-TypeScript import.
 */
declare module '*.md' {
  const content: string;
  export default content;
}
