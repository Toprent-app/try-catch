/**
 * Smoke test for the built `/nextjs` entry under real Node ESM with the real
 * `@sentry/nextjs`. Vitest's module interop exposes named exports that Node
 * does not, so only plain `node` reproduces a consumer that loads the
 * package as ESM (as Next.js does on the server). Run it after `npm run build`.
 *
 * Exits non-zero when no Sentry event, or no breadcrumb, reaches `beforeSend`.
 */
import Sentry from '@sentry/nextjs';
import Try from '@power-rent/try-catch/nextjs';

const events = [];

Sentry.init({
  dsn: 'https://public@example.invalid/1',
  tracesSampleRate: 0,
  beforeSend(event) {
    events.push(event);
    return null;
  },
});

async function failingLoad(params) {
  throw new Error(`load ${params.id} failed`);
}

await new Try(failingLoad, { id: 42 })
  .breadcrumbs(['id'])
  .report('smoke: load failed')
  .value();

await Sentry.flush(2000);

const [event] = events;
const failures = [];
if (!event) {
  failures.push('no Sentry event reached beforeSend');
} else {
  const hasBreadcrumb = (event.breadcrumbs ?? []).some(
    (crumb) => crumb.message === 'Calling failingLoad function',
  );
  if (!hasBreadcrumb) {
    failures.push('the breadcrumb for failingLoad is missing from the event');
  }
  if (event.tags?.library !== '@power-rent/try-catch') {
    failures.push('the event lacks the library tag');
  }
}

if (failures.length > 0) {
  console.error(`smoke-sentry-esm FAILED:\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log(
  `smoke-sentry-esm OK: captured "${event.exception?.values?.[0]?.value}"`,
);
