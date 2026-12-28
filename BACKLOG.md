# Backlog

## M5
- Resolve simple one-level `fetch` wrappers: when a function passes its own parameter to `fetch`
  (`function post(path, body) { return fetch(path, ...) }`), take the URL from each caller.
- Nice to have: Next.js file-based routes (`app/**/route.ts`, `pages/api/**`).
