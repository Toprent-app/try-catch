---
'@power-rent/try-catch': patch
---

Fix two bugs.

- Server-side Sentry reports from `@power-rent/try-catch/nextjs` are no longer dropped. Since 2.0.1 the ESM build is real Node ESM, and under real Node ESM the CommonJS-only server build of `@sentry/nextjs` exposes `captureException` and `addBreadcrumb` on `default` only. The Sentry reporters now fall back to `default` when the namespace has no top-level `captureException`. A reporter that throws is now always logged with `console.error`, with or without `.debug()`.
- The wrapped function is called with an `undefined` receiver. It received the `Try` instance as `this`. A strict-mode function (every ES module and class method) observes `this === undefined`; a sloppy-mode function observes `globalThis`.
