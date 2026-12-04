import { NoopReporter } from '../core/reporter.js';
import type { Reporter, ErrorReportConfig } from '../core/reporter.js';

/**
 * Minimal subset of the Sentry SDK surface the reporters depend on. Kept loose
 * so the `@sentry/node`, `@sentry/browser`, and `@sentry/nextjs` namespaces all
 * satisfy it structurally without coupling to a specific Sentry version.
 */
export interface SentryLike {
  captureException(error: unknown, hint?: unknown): unknown;
  addBreadcrumb(breadcrumb: unknown): unknown;
}

/**
 * What an `import * as Sentry from '@sentry/...'` can yield. Under real Node
 * ESM, a CommonJS-only package (such as the server build of `@sentry/nextjs`)
 * exposes its functions on `default` only, because Node's CommonJS lexer finds
 * no static named exports. Bundlers and Vitest add the named exports too.
 */
export type SentryNamespace = SentryLike | { readonly default: SentryLike };

function resolveSentry(namespace: SentryNamespace): SentryLike {
  const candidate = namespace as Partial<SentryLike> & {
    readonly default?: SentryLike;
  };
  return typeof candidate.captureException === 'function'
    ? (namespace as SentryLike)
    : (candidate.default ?? (namespace as SentryLike));
}

/**
 * Build a {@link Reporter} backed by a Sentry SDK instance.
 *
 * The node, browser, and nextjs adapters differ only in which `@sentry/*`
 * package they import, so they all delegate here. Breadcrumbs are added by the
 * `Try` core (via `addBreadcrumbs`) before `report()` runs, so `report()`
 * deliberately does not add them — doing so would duplicate every breadcrumb.
 */
export function createSentryReporter(namespace: SentryNamespace): Reporter {
  const Sentry = resolveSentry(namespace);
  const base = new NoopReporter();
  const createWrappedError = (error: Error, message: string): Error =>
    base.createWrappedError(error, message);

  return {
    report(error: Error, config: ErrorReportConfig): void {
      const errorToReport =
        config.message === undefined
          ? error
          : createWrappedError(error, config.message);

      Sentry.captureException(errorToReport, {
        tags: { ...config.tags, library: '@power-rent/try-catch' },
      });
    },

    addBreadcrumbs(
      data: Record<string, unknown>,
      functionName = 'anonymous',
    ): void {
      Sentry.addBreadcrumb({
        message: `Calling ${functionName} function`,
        data,
      });
    },

    createWrappedError,
  };
}
