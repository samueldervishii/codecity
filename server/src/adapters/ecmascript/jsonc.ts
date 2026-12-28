/** Parses JSON with comments and trailing commas, as used by tsconfig. Returns null if it is broken. */
export function parseJsonc(text: string): unknown {
  // Strings are matched first and kept, so "@/*" is never mistaken for a comment.
  const clean = text
    .replace(/^\uFEFF/, '')
    .replace(/("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (_, string: string | undefined) => string ?? '')
    .replace(/("(?:\\.|[^"\\])*")|,(?=\s*[}\]])/g, (_, string: string | undefined) => string ?? '');
  try {
    return JSON.parse(clean);
  } catch {
    return null;
  }
}
