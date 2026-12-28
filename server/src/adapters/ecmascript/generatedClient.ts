/** Spots clients generated from an OpenAPI file: many calls that pass a literal url to a request function. */
export const isGeneratedClient = (text: string): boolean =>
  /\burl:\s*['"`]\//.test(text) && /\.(get|post|put|patch|delete)\b[\s\S]{0,400}?\burl:|\bmethod:\s*['"`][A-Za-z]+['"`]/.test(text);
