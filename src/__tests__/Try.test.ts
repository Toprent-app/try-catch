import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';

import Try from '../nextjs';

// Mock Sentry SDK
vi.mock('@sentry/nextjs', () => {
  return {
    captureException: vi.fn(),
    addBreadcrumb: vi.fn(),
  };
});

import * as Sentry from '@sentry/nextjs';
import type { TryResult } from '..';
import { withFinally } from './helpers/withFinally';

class GraphQLError extends Error {
  name = 'GraphQLError';
}

class TestClass {
  private readonly name: string;

  constructor(name: string) {
    this.name = name;
  }

  async greet({ greeting }: { greeting: string }) {
    return `${greeting}, I'm ${this.name}`;
  }

  greetSync({ greeting }: { greeting: string }) {
    return `${greeting}, I'm ${this.name}`;
  }
}

describe('Try', () => {
  afterEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    Try.throwThroughErrorTypes([]);
  });

  describe('async', () => {
    async function throwingFunction(
      _params: Record<string, unknown>,
    ): Promise<{ ok: boolean }> {
      throw new Error('boom');
    }

    async function throwingCustomError(
      _params: Record<string, unknown>,
    ): Promise<{ ok: boolean }> {
      throw new GraphQLError('validation error');
    }

    async function successfulFunction(
      params: Record<string, unknown>,
    ): Promise<{ ok: boolean }> {
      return { ok: true, ...params };
    }

    function returnsPromiseOrRejects(shouldReject: boolean): Promise<string> {
      if (shouldReject) {
        return Promise.reject(new Error('boom'));
      }

      return Promise.resolve('ok');
    }

    function throwsBeforePromise(): Promise<number> {
      throw new Error('boom');
    }

    it('returns the configured default after a failure without reporting', async () => {
      const defaultVal = { value: 'fallback' };
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      const result = await new Try(throwingFunction, params)
        .debug(false)
        .default(defaultVal)
        .value();

      expect(result).toBe(defaultVal);
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    });

    it('returns the configured default and reports the failure', async () => {
      const defaultVal = { value: 'fallback' };
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      const result = await new Try(throwingFunction, params)
        .debug(false)
        .report('failed to get data')
        .default(defaultVal)
        .value();

      expect(result).toBe(defaultVal);
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    });

    it('rethrows a failed execution from unwrap without reporting', async () => {
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      const exec = new Try(throwingFunction, params).debug(false).unwrap();

      await expect(exec).rejects.toThrow('boom');
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    });

    it('returns undefined after an unhandled failure', async () => {
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      const result = await new Try(throwingFunction, params)
        .debug(false)
        .value();

      expect(result).toBe(undefined);
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    });

    it('returns the successful function value', async () => {
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      const result = await new Try(successfulFunction, params).value();

      expect(result).toEqual({ ok: true, ...params });
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    });

    describe('sync return behavior', () => {
      it('returns sync value immediately (no Promise)', () => {
        const result = new Try(() => 'ok').value();

        expect(result).toBe('ok');
        expect(result).not.toBeInstanceOf(Promise);
      });

      it('returns default value on sync error', () => {
        const result = new Try(() => {
          throw new Error('boom');
        })
          .default('fallback')
          .value();

        expect(result).toBe('fallback');
      });

      it('captures sync error for error() and result()', () => {
        const error = new Try(() => {
          throw new Error('boom');
        }).error();

        const result = new Try(() => {
          throw new Error('boom');
        }).result();

        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toBe('boom');
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.message).toBe('boom');
        }
      });

      it('throws on unwrap for sync error', () => {
        expect(() =>
          new Try(() => {
            throw new Error('boom');
          }).unwrap(),
        ).toThrow('boom');
      });

      it('runs finally immediately for sync path and returns Try instance', () => {
        const finallySpy = vi.fn();
        const tryInstance = new Try(() => 'ok');

        const chained = withFinally(tryInstance, finallySpy);
        const value = tryInstance.value();

        expect(chained).toBe(tryInstance);
        expect(value).toBe('ok');
        expect(finallySpy).toHaveBeenCalledTimes(1);
      });
    });

    it('treats promise-returning functions as async when they reject', async () => {
      const valuePromise = new Try(returnsPromiseOrRejects, true).value();

      expect(valuePromise).toBeInstanceOf(Promise);
      await expect(valuePromise).resolves.toBeUndefined();

      const errorPromise = new Try(returnsPromiseOrRejects, true).error();

      expect(errorPromise).toBeInstanceOf(Promise);
      const error = await errorPromise;
      expect(error).toBeInstanceOf(Error);
      expect(error?.message).toBe('boom');
    });

    it('settles sync for Promise-typed functions that throw before returning', async () => {
      const value = new Try(throwsBeforePromise).value();
      expect(value).not.toBeInstanceOf(Promise);
      expect(value).toBeUndefined();
      await expect(Promise.resolve(value)).resolves.toBeUndefined();

      const error = new Try(throwsBeforePromise).error();
      expect(error).not.toBeInstanceOf(Promise);
      expect(error).toBeInstanceOf(Error);
      expect(error).toHaveProperty('message', 'boom');
      await expect(Promise.resolve(error)).resolves.toBeInstanceOf(Error);

      expect(() => new Try(throwsBeforePromise).unwrap()).toThrow('boom');
    });

    it('throws the reported error message and captures the failure', async () => {
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      const exec = new Try(throwingFunction, params)
        .debug(false)
        .report('failed')
        .unwrap();

      await expect(exec).rejects.toThrow('failed');
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    });

    it('preserves the original error when unwrap has no report', async () => {
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      const exec = new Try(throwingFunction, params).debug(false).unwrap();

      await expect(exec).rejects.toThrow('boom');
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('emits breadcrumbs with the selected parameter data', async () => {
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      await new Try(throwingFunction, params)
        .debug(false)
        .breadcrumbs(['parameterKey'])
        .value();

      expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Calling throwingFunction function',
          data: {
            parameterKey: 'alpha',
          },
        }),
      );
    });

    it('returns the successful function result from unwrap', async () => {
      const params = { parameterKey: 'alpha' };

      const result = await new Try(successfulFunction, params).unwrap();

      expect(result).toEqual({ ok: true, ...params });
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('returns the result of a bound class method', async () => {
      const greeting = 'Hi!';
      const newTest = new TestClass('newTest');

      const result = await new Try(newTest.greet.bind(newTest), {
        greeting,
      }).unwrap();

      expect(result).toEqual("Hi!, I'm newTest");
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('adds individual tags to the captured failure', async () => {
      const params = { parameterKey: 'alpha' };

      const exec = new Try(throwingFunction, params)
        .debug(false)
        .report('failed')
        .tag('name', 'value')
        .tag('test', 'true')
        .unwrap();

      await expect(exec).rejects.toThrow('failed');

      const expectedError = new Error('failed');
      expectedError.cause = new Error('boom');

      expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
        tags: {
          library: '@power-rent/try-catch',
          name: 'value',
          test: 'true',
        },
      });
    });

    it('adds a tag collection to the captured failure', async () => {
      const params = { parameterKey: 'alpha' };

      const exec = new Try(throwingFunction, params)
        .debug(false)
        .report('failed')
        .tags({
          component: 'payment-service',
          operation: 'charge-card',
          gateway: 'stripe',
          version: '2.1.0',
        })
        .unwrap();

      await expect(exec).rejects.toThrow('failed');

      const expectedError = new Error('failed');
      expectedError.cause = new Error('boom');

      expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
        tags: {
          library: '@power-rent/try-catch',
          component: 'payment-service',
          operation: 'charge-card',
          gateway: 'stripe',
          version: '2.1.0',
        },
      });
    });

    it('combines tag collections with individual tags', async () => {
      const params = { parameterKey: 'alpha' };

      const exec = new Try(throwingFunction, params)
        .debug(false)
        .report('failed')
        .tags({ module: 'data-processor', version: '1.0' })
        .tag('requestId', 'req-123')
        .tag('userId', 'user-456')
        .unwrap();

      await expect(exec).rejects.toThrow('failed');

      const expectedError = new Error('failed');
      expectedError.cause = new Error('boom');

      expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
        tags: {
          library: '@power-rent/try-catch',
          module: 'data-processor',
          version: '1.0',
          requestId: 'req-123',
          userId: 'user-456',
        },
      });
    });

    it('overwrites matching tag keys across repeated tags calls', async () => {
      const params = { parameterKey: 'alpha' };

      const exec = new Try(throwingFunction, params)
        .debug(false)
        .report('failed')
        .tags({ version: '1.0', env: 'prod' })
        .tags({ version: '2.0', component: 'api' }) // version should be overridden
        .unwrap();

      await expect(exec).rejects.toThrow('failed');

      const expectedError = new Error('failed');
      expectedError.cause = new Error('boom');

      expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
        tags: {
          library: '@power-rent/try-catch',
          version: '2.0', // overridden value
          env: 'prod',
          component: 'api',
        },
      });
    });

    it('accepts an empty tag collection before individual tags', async () => {
      const params = { parameterKey: 'alpha' };

      const exec = new Try(throwingFunction, params)
        .debug(false)
        .report('failed')
        .tags({}) // empty object should work
        .tag('single', 'tag')
        .unwrap();

      await expect(exec).rejects.toThrow('failed');

      const expectedError = new Error('failed');
      expectedError.cause = new Error('boom');

      expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
        tags: {
          library: '@power-rent/try-catch',
          single: 'tag',
        },
      });
    });

    it('returns the original failure from error()', async () => {
      const params = { parameterKey: 'alpha' };

      const result = await new Try(throwingFunction, params)
        .debug(false)
        .error();

      expect(result).toEqual(new Error('boom'));
    });

    it('skips reporting when error() has no report configuration', async () => {
      const params = { parameterKey: 'alpha' };

      await new Try(throwingFunction, params).debug(false).error();

      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    });

    it('reports a failure consumed through error()', async () => {
      const params = { parameterKey: 'alpha' };

      await new Try(throwingFunction, params)
        .debug(false)
        .report('failed')
        .error();

      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    });

    it('returns undefined without reporting when error() observes success', async () => {
      const params = { parameterKey: 'alpha' };

      const result = await new Try(successfulFunction, params)
        .report('failed')
        .error();

      expect(result).toBeUndefined();
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('emits breadcrumbs without reporting when error() has no report configuration', async () => {
      const params = { parameterKey: 'alpha' };

      await new Try(throwingFunction, params)
        .debug(false)
        .breadcrumbs(['parameterKey'])
        .error();

      expect(Sentry.addBreadcrumb).toHaveBeenCalledTimes(1);
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('throws a configured throw-through error without reporting', async () => {
      Try.throwThroughErrorTypes(['GraphQLError']);
      const params = { parameterKey: 'alpha' };

      const exec = new Try(throwingCustomError, params)
        .debug(false)
        .report('failed')
        .unwrap();

      await expect(exec).rejects.toThrow('validation error');
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('returns a default shaped like the return type, so callers read its fields without an undefined check', async () => {
      const params = { parameterKey: 'alpha' };

      const result = await new Try(throwingFunction, params)
        .debug(false)
        .default({ ok: true })
        .value();

      expect(result.ok).toBe(true);
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('runs the finally callback after success', async () => {
      const params = { parameterKey: 'alpha' };
      const finallySpy = vi.fn();

      await new Try(successfulFunction, params).finally(finallySpy).unwrap();

      expect(finallySpy).toHaveBeenCalledTimes(1);
    });

    it('runs the finally callback after failure', async () => {
      const params = { parameterKey: 'alpha' };
      const finallySpy = vi.fn();

      const exec = new Try(throwingFunction, params)
        .debug(false)
        .finally(finallySpy)
        .unwrap();
      await expect(exec).rejects.toThrow('boom');
      expect(finallySpy).toHaveBeenCalledTimes(1);
    });

    it('passes string arguments to the wrapped function', async () => {
      async function greet(name: string, greeting: string = 'Hello') {
        return `${greeting}, ${name}!`;
      }

      const result = await new Try(greet, 'Alice', 'Hi').value();
      expect(result).toBe('Hi, Alice!');
    });

    it('passes number arguments to the wrapped function', async () => {
      async function add(a: number, b: number) {
        return a + b;
      }

      const result = await new Try(add, 5, 3).unwrap();
      expect(result).toBe(8);
    });

    it('passes mixed argument types to the wrapped function', async () => {
      async function formatMessage(
        id: number,
        message: string,
        urgent: boolean,
      ) {
        const prefix = urgent ? '[URGENT]' : '[INFO]';
        return `${prefix} #${id}: ${message}`;
      }

      const result = await new Try(
        formatMessage,
        123,
        'Test message',
        true,
      ).value();
      expect(result).toBe('[URGENT] #123: Test message');
    });

    it('invokes a wrapped function with no arguments', async () => {
      async function getCurrentTime() {
        return Date.now();
      }

      const result = await new Try(getCurrentTime).value();
      expect(typeof result).toBe('number');
      expect(result).toBeGreaterThan(0);
    });

    it('accepts primitive arguments when breadcrumb extraction is omitted', async () => {
      async function processString(str: string) {
        return str.toUpperCase();
      }

      // This should show a TypeScript error if breadcrumbs is called with non-object parameter
      const tryInstance = new Try(processString, 'hello');

      // Test that it still works without breadcrumbs
      const result = await tryInstance
        .report('String processing failed')
        .tag('operation', 'uppercase')
        .value();

      expect(result).toBe('HELLO');
    });

    it('keeps failed executions silent by default, so console output is opt-in', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };

      await new Try(throwingFunction, params).value();

      expect(consoleSpy).not.toHaveBeenCalled();
    });

    it('logs failed executions when debug is enabled', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };

      await new Try(throwingFunction, params).debug().value();

      expect(consoleSpy).toHaveBeenCalledWith(new Error('boom'));
    });

    it('keeps failed executions silent when debug is explicitly disabled', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };

      await new Try(throwingFunction, params).debug(false).value();

      expect(consoleSpy).not.toHaveBeenCalled();
    });

    it('logs finally callback failures when debug is enabled', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };
      const throwingFinally = () => {
        throw new Error('finally error');
      };

      await new Try(successfulFunction, params)
        .debug()
        .finally(throwingFinally)
        .value();

      expect(consoleSpy).toHaveBeenCalledWith(
        'Error in finally callback',
        new Error('finally error'),
      );
    });

    it('keeps finally callback failures silent by default', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };
      const throwingFinally = () => {
        throw new Error('finally error');
      };

      await new Try(successfulFunction, params)
        .finally(throwingFinally)
        .value();

      expect(consoleSpy).not.toHaveBeenCalled();
    });

    it('logs failures when a runtime condition enables debug', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };
      const isDevelopment = true;

      await new Try(throwingFunction, params).debug(isDevelopment).value();

      expect(consoleSpy).toHaveBeenCalledWith(new Error('boom'));
    });

    it('labels breadcrumbs from unnamed callbacks as anonymous', async () => {
      const params = { parameterKey: 'beta' };

      await new Try(async (_data: Record<string, unknown>) => {
        throw new Error('anonymous error');
      }, params)
        .debug(false)
        .breadcrumbs(['parameterKey'])
        .value();

      expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Calling anonymous function',
          data: {
            parameterKey: 'beta',
          },
        }),
      );
    });

    it('awaits an async finally callback after success', async () => {
      const params = { parameterKey: 'alpha' };
      const finallySpy = vi.fn();
      let asyncCallbackResolved = false;

      const asyncFinally = async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        asyncCallbackResolved = true;
        finallySpy();
      };

      await new Try(successfulFunction, params).finally(asyncFinally).unwrap();

      expect(asyncCallbackResolved).toBe(true);
      expect(finallySpy).toHaveBeenCalledTimes(1);
    });

    it('awaits an async finally callback after failure', async () => {
      const params = { parameterKey: 'alpha' };
      const finallySpy = vi.fn();
      let asyncCallbackResolved = false;

      const asyncFinally = async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        asyncCallbackResolved = true;
        finallySpy();
      };

      const exec = new Try(throwingFunction, params)
        .debug(false)
        .finally(asyncFinally)
        .unwrap();

      await expect(exec).rejects.toThrow('boom');
      expect(asyncCallbackResolved).toBe(true);
      expect(finallySpy).toHaveBeenCalledTimes(1);
    });

    it('logs rejected async finally callbacks when debug is enabled', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };

      const throwingAsyncFinally = async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        throw new Error('async finally error');
      };

      await new Try(successfulFunction, params)
        .debug()
        .finally(throwingAsyncFinally)
        .value();

      expect(consoleSpy).toHaveBeenCalledWith(
        'Error in finally callback',
        new Error('async finally error'),
      );
    });

    it('keeps rejected async finally callbacks silent when debug is disabled', async () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };

      const throwingAsyncFinally = async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        throw new Error('async finally error');
      };

      await new Try(successfulFunction, params)
        .debug(false)
        .finally(throwingAsyncFinally)
        .value();

      expect(consoleSpy).not.toHaveBeenCalled();
    });

    describe('.result() method', () => {
      it('returns a success result with the function value', async () => {
        const params = { parameterKey: 'alpha' };

        const result = await new Try(successfulFunction, params).result();

        expect(result).toEqual({
          success: true,
          value: { ok: true, ...params },
        });
      });

      it('returns a failure result with the original error', async () => {
        const params = { parameterKey: 'alpha' };

        const result = await new Try(throwingFunction, params)
          .debug(false)
          .result();

        expect(result).toEqual({
          success: false,
          error: new Error('boom'),
        });
      });

      it('skips reporting when result() has no report configuration', async () => {
        const params = { parameterKey: 'alpha' };

        await new Try(throwingFunction, params).debug(false).result();

        expect(Sentry.captureException).not.toHaveBeenCalled();
        expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
      });

      it('reports a failure consumed through result()', async () => {
        const params = { parameterKey: 'alpha' };

        await new Try(throwingFunction, params)
          .debug(false)
          .report('failed')
          .result();

        expect(Sentry.captureException).toHaveBeenCalledTimes(1);
      });

      it('emits breadcrumbs without reporting when result() has no report configuration', async () => {
        const params = { parameterKey: 'alpha' };

        await new Try(throwingFunction, params)
          .debug(false)
          .breadcrumbs(['parameterKey'])
          .result();

        expect(Sentry.addBreadcrumb).toHaveBeenCalledTimes(1);
        expect(Sentry.captureException).not.toHaveBeenCalled();
      });

      it('narrows a successful result through its discriminant', async () => {
        const params = { parameterKey: 'alpha' };

        const result = await new Try(successfulFunction, params).result();

        if (result.success) {
          expect(result.value).toEqual({ ok: true, ...params });
          // TypeScript should know that result.error doesn't exist here
          expect('error' in result).toBe(false);
        } else {
          // This branch shouldn't execute for successful function
          expect(true).toBe(false);
        }
      });

      it('exposes the error branch for guarded result access', async () => {
        const params = { parameterKey: 'alpha' };

        const result = await new Try(throwingFunction, params)
          .debug(false)
          .result();

        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.message).toBe('boom');
          // TypeScript should know that result.value doesn't exist here
          expect('value' in result).toBe(false);
        }
      });

      it('runs finally callbacks when result() consumes the execution', async () => {
        const params = { parameterKey: 'alpha' };
        const finallySpy = vi.fn();

        const result = await new Try(successfulFunction, params)
          .finally(finallySpy)
          .result();

        expect(result.success).toBe(true);
        expect(finallySpy).toHaveBeenCalledTimes(1);
      });

      it('reuses the cached result across repeated calls', async () => {
        const params = { parameterKey: 'alpha' };
        const fnSpy = vi.fn().mockResolvedValue({ cached: true });

        const tryInstance = new Try(fnSpy, params);

        const result1 = await tryInstance.result();
        const result2 = await tryInstance.result();

        expect(fnSpy).toHaveBeenCalledTimes(1);
        expect(result1).toBe(result2); // Same object reference
        expect(result1.success).toBe(true);
        if (result1.success) {
          expect(result1.value).toEqual({ cached: true });
        }
      });

      it('awaits async finally callbacks before returning a result', async () => {
        const params = { parameterKey: 'alpha' };
        const finallySpy = vi.fn();
        let asyncCallbackResolved = false;

        const asyncFinally = async () => {
          await new Promise((resolve) => setTimeout(resolve, 10));
          asyncCallbackResolved = true;
          finallySpy();
        };

        const result = await new Try(successfulFunction, params)
          .finally(asyncFinally)
          .result();

        expect(result.success).toBe(true);
        expect(asyncCallbackResolved).toBe(true);
        expect(finallySpy).toHaveBeenCalledTimes(1);
      });

      it('exports TryResult for explicitly typed results', async () => {
        const params = { parameterKey: 'alpha' };

        // This test verifies that TryResult type is properly exported
        const result: TryResult<{ ok: boolean }> = await new Try(
          successfulFunction,
          params,
        ).result();

        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.value).toEqual({ ok: true, ...params });
        }
      });
    });

    describe('tags() method with different execution modes', () => {
      it('includes configured tags when value() reports a failure', async () => {
        const params = { parameterKey: 'alpha' };

        const result = await new Try(throwingFunction, params)
          .debug(false)
          .report('failed')
          .tags({ component: 'test', version: '1.0' })
          .value();

        expect(result).toBe(undefined);

        const expectedError = new Error('failed');
        expectedError.cause = new Error('boom');

        expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
          tags: {
            library: '@power-rent/try-catch',
            component: 'test',
            version: '1.0',
          },
        });
      });

      it('preserves a successful result when tags are configured', async () => {
        const params = { parameterKey: 'alpha' };

        const result = await new Try(successfulFunction, params)
          .tags({ component: 'test', version: '1.0' })
          .result();

        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.value).toEqual({ ok: true, ...params });
        }

        // tags() with .result() should not report to Sentry
        expect(Sentry.captureException).not.toHaveBeenCalled();
      });

      it('combines tags across mixed chain order before reporting', async () => {
        const params = { parameterKey: 'alpha' };

        const exec = new Try(throwingFunction, params)
          .tags({ component: 'payment' })
          .debug(false)
          .tag('operation', 'charge')
          .report('failed')
          .tags({ version: '2.0' })
          .unwrap();

        await expect(exec).rejects.toThrow('failed');

        const expectedError = new Error('failed');
        expectedError.cause = new Error('boom');

        expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
          tags: {
            library: '@power-rent/try-catch',
            component: 'payment',
            operation: 'charge',
            version: '2.0',
          },
        });
      });
    });
  });

  describe('sync', () => {
    function throwingFunction(_params: Record<string, unknown>): {
      ok: boolean;
    } {
      throw new Error('boom');
    }

    function throwingCustomError(_params: Record<string, unknown>): {
      ok: boolean;
    } {
      throw new GraphQLError('validation error');
    }

    function successfulFunction(params: Record<string, unknown>): {
      ok: boolean;
    } {
      return { ok: true, ...params };
    }

    it('returns the configured default after a failure without reporting', () => {
      const defaultVal = { value: 'fallback' };
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      const result = new Try(throwingFunction, params)
        .debug(false)
        .default(defaultVal)
        .value();

      expect(result).toBe(defaultVal);
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    });

    it('returns a falsy success value, so .default() applies only after a failure', () => {
      const defaultVal = { value: 'fallback' };

      const result = new Try(() => false).default(defaultVal).value();

      expect(result).toBe(false);
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    });

    it('returns the configured default and reports the failure', () => {
      const defaultVal = { value: 'fallback' };
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      const result = new Try(throwingFunction, params)
        .debug(false)
        .report('failed to get data')
        .default(defaultVal)
        .value();

      expect(result).toBe(defaultVal);
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    });

    it('rethrows a failed execution from unwrap without reporting', () => {
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      expect(() => {
        new Try(throwingFunction, params).debug(false).unwrap();
      }).toThrow('boom');
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    });

    it('returns undefined after an unhandled failure', () => {
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      const result = new Try(throwingFunction, params).debug(false).value();

      expect(result).toBe(undefined);
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    });

    it('runs an async finally callback when a promise-typed function throws synchronously', async () => {
      const order: string[] = [];
      const fn = (): Promise<number> => {
        throw new Error('boom');
      };
      let finallyRuns = 0;

      new Try(fn)
        .finally(async () => {
          finallyRuns += 1;
          order.push('finally');
        })
        .error();
      order.push('terminal');

      await Promise.resolve();

      expect(order).toEqual(['finally', 'terminal']);
      expect(finallyRuns).toBe(1);

      expect(() => new Try(fn).finally(async () => {}).unwrap()).toThrow(
        'boom',
      );
    });

    it('returns the successful function value', () => {
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      const result = new Try(successfulFunction, params).value();

      expect(result).toEqual({ ok: true, ...params });
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    });

    describe('sync return behavior', () => {
      it('returns sync value immediately (no Promise)', () => {
        const result = new Try(() => 'ok').value();

        expect(result).toBe('ok');
        expect(result).not.toBeInstanceOf(Promise);
      });

      it('returns default value on sync error', () => {
        const result = new Try(() => {
          throw new Error('boom');
        })
          .default('fallback')
          .value();

        expect(result).toBe('fallback');
      });

      it('captures sync error for error() and result()', () => {
        const error = new Try(() => {
          throw new Error('boom');
        }).error();

        const result = new Try(() => {
          throw new Error('boom');
        }).result();

        expect(error).toBeInstanceOf(Error);
        expect((error as Error).message).toBe('boom');
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.message).toBe('boom');
        }
      });

      it('throws on unwrap for sync error', () => {
        expect(() =>
          new Try(() => {
            throw new Error('boom');
          }).unwrap(),
        ).toThrow('boom');
      });

      it('runs finally immediately for sync path and returns Try instance', () => {
        const finallySpy = vi.fn();
        const tryInstance = new Try(() => 'ok');

        const chained = withFinally(tryInstance, finallySpy);
        const value = tryInstance.value();

        expect(chained).toBe(tryInstance);
        expect(value).toBe('ok');
        expect(finallySpy).toHaveBeenCalledTimes(1);
      });
    });

    it('throws the reported error message and captures the failure', () => {
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      expect(() => {
        new Try(throwingFunction, params).report('failed').unwrap();
      }).toThrow('failed');
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    });

    it('preserves the original error when unwrap has no report', () => {
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      expect(() => {
        new Try(throwingFunction, params).unwrap();
      }).toThrow('boom');
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('emits breadcrumbs with the selected parameter data', () => {
      const params = { parameterKey: 'alpha', parameterKey1: 'beta' };

      new Try(throwingFunction, params)
        .debug(false)
        .breadcrumbs(['parameterKey'])
        .value();

      expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Calling throwingFunction function',
          data: {
            parameterKey: 'alpha',
          },
        }),
      );
    });

    it('returns the successful function result from unwrap', () => {
      const params = { parameterKey: 'alpha' };

      const result = new Try(successfulFunction, params).unwrap();

      expect(result).toEqual({ ok: true, ...params });
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('returns the result of a bound class method', () => {
      const greeting = 'Hi!';
      const newTest = new TestClass('newTest');

      const result = new Try(newTest.greetSync.bind(newTest), {
        greeting,
      }).unwrap();

      expect(result).toEqual("Hi!, I'm newTest");
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('adds individual tags to the captured failure', () => {
      const params = { parameterKey: 'alpha' };

      expect(() => {
        new Try(throwingFunction, params)
          .debug(false)
          .report('failed')
          .tag('name', 'value')
          .tag('test', 'true')
          .unwrap();
      }).toThrow('failed');

      const expectedError = new Error('failed');
      expectedError.cause = new Error('boom');

      expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
        tags: {
          library: '@power-rent/try-catch',
          name: 'value',
          test: 'true',
        },
      });
    });

    it('adds a tag collection to the captured failure', () => {
      const params = { parameterKey: 'alpha' };

      expect(() => {
        new Try(throwingFunction, params)
          .debug(false)
          .report('failed')
          .tags({
            component: 'payment-service',
            operation: 'charge-card',
            gateway: 'stripe',
            version: '2.1.0',
          })
          .unwrap();
      }).toThrow('failed');

      const expectedError = new Error('failed');
      expectedError.cause = new Error('boom');

      expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
        tags: {
          library: '@power-rent/try-catch',
          component: 'payment-service',
          operation: 'charge-card',
          gateway: 'stripe',
          version: '2.1.0',
        },
      });
    });

    it('combines tag collections with individual tags', () => {
      const params = { parameterKey: 'alpha' };

      expect(() => {
        new Try(throwingFunction, params)
          .debug(false)
          .report('failed')
          .tags({ module: 'data-processor', version: '1.0' })
          .tag('requestId', 'req-123')
          .tag('userId', 'user-456')
          .unwrap();
      }).toThrow('failed');

      const expectedError = new Error('failed');
      expectedError.cause = new Error('boom');

      expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
        tags: {
          library: '@power-rent/try-catch',
          module: 'data-processor',
          version: '1.0',
          requestId: 'req-123',
          userId: 'user-456',
        },
      });
    });

    it('overwrites matching tag keys across repeated tags calls', () => {
      const params = { parameterKey: 'alpha' };

      expect(() => {
        new Try(throwingFunction, params)
          .debug(false)
          .report('failed')
          .tags({ version: '1.0', env: 'prod' })
          .tags({ version: '2.0', component: 'api' }) // version should be overridden
          .unwrap();
      }).toThrow('failed');

      const expectedError = new Error('failed');
      expectedError.cause = new Error('boom');

      expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
        tags: {
          library: '@power-rent/try-catch',
          version: '2.0', // overridden value
          env: 'prod',
          component: 'api',
        },
      });
    });

    it('accepts an empty tag collection before individual tags', () => {
      const params = { parameterKey: 'alpha' };

      expect(() => {
        new Try(throwingFunction, params)
          .debug(false)
          .report('failed')
          .tags({}) // empty object should work
          .tag('single', 'tag')
          .unwrap();
      }).toThrow('failed');

      const expectedError = new Error('failed');
      expectedError.cause = new Error('boom');

      expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
        tags: {
          library: '@power-rent/try-catch',
          single: 'tag',
        },
      });
    });

    it('returns the original failure from error()', () => {
      const params = { parameterKey: 'alpha' };

      const result = new Try(throwingFunction, params).debug(false).error();

      expect(result).toEqual(new Error('boom'));
    });

    it('skips reporting when error() has no report configuration', () => {
      const params = { parameterKey: 'alpha' };

      new Try(throwingFunction, params).debug(false).error();

      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
    });

    it('returns undefined without reporting when error() observes success', () => {
      const params = { parameterKey: 'alpha' };

      const result = new Try(successfulFunction, params)
        .report('failed')
        .error();

      expect(result).toBeUndefined();
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('emits breadcrumbs without reporting when error() has no report configuration', () => {
      const params = { parameterKey: 'alpha' };

      new Try(throwingFunction, params)
        .debug(false)
        .breadcrumbs(['parameterKey'])
        .error();

      expect(Sentry.addBreadcrumb).toHaveBeenCalledTimes(1);
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('throws a configured throw-through error without reporting', () => {
      Try.throwThroughErrorTypes(['GraphQLError']);
      const params = { parameterKey: 'alpha' };

      expect(() => {
        new Try(throwingCustomError, params)
          .debug(false)
          .report('failed')
          .unwrap();
      }).toThrow('validation error');
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('returns a default shaped like the return type, so callers read its fields without an undefined check', () => {
      const params = { parameterKey: 'alpha' };

      const result = new Try(throwingFunction, params)
        .debug(false)
        .default({ ok: true })
        .value();

      expect(result.ok).toBe(true);
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it('runs the finally callback after success', () => {
      const params = { parameterKey: 'alpha' };
      const finallySpy = vi.fn();

      withFinally(new Try(successfulFunction, params), finallySpy).unwrap();

      expect(finallySpy).toHaveBeenCalledTimes(1);
    });

    it('runs the finally callback after failure', () => {
      const params = { parameterKey: 'alpha' };
      const finallySpy = vi.fn();

      expect(() => {
        withFinally(
          new Try(throwingFunction, params).debug(false),
          finallySpy,
        ).unwrap();
      }).toThrow('boom');
      expect(finallySpy).toHaveBeenCalledTimes(1);
    });

    it('passes string arguments to the wrapped function', () => {
      function greet(name: string, greeting: string = 'Hello') {
        return `${greeting}, ${name}!`;
      }

      const result = new Try(greet, 'Alice', 'Hi').value();
      expect(result).toBe('Hi, Alice!');
    });

    it('passes number arguments to the wrapped function', () => {
      function add(a: number, b: number): number {
        return a + b;
      }

      const result = new Try(add, 5, 3).unwrap();
      expect(result).toBe(8);
    });

    it('passes mixed argument types to the wrapped function', () => {
      function formatMessage(
        id: number,
        message: string,
        urgent: boolean,
      ): string {
        const prefix = urgent ? '[URGENT]' : '[INFO]';
        return `${prefix} #${id}: ${message}`;
      }

      const result = new Try(formatMessage, 123, 'Test message', true).value();
      expect(result).toBe('[URGENT] #123: Test message');
    });

    it('invokes a wrapped function with no arguments', () => {
      function getCurrentTime(): number {
        return Date.now();
      }

      const result = new Try(getCurrentTime).value();
      expect(typeof result).toBe('number');
      expect(result).toBeGreaterThan(0);
    });

    it('accepts primitive arguments when breadcrumb extraction is omitted', () => {
      function processString(str: string): string {
        return str.toUpperCase();
      }

      // This should show a TypeScript error if breadcrumbs is called with non-object parameter
      const tryInstance = new Try(processString, 'hello');

      // Test that it still works without breadcrumbs
      const result = tryInstance
        .report('String processing failed')
        .tag('operation', 'uppercase')
        .value();

      expect(result).toBe('HELLO');
    });

    it('keeps failed executions silent by default, so console output is opt-in', () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };

      new Try(throwingFunction, params).value();

      expect(consoleSpy).not.toHaveBeenCalled();
    });

    it('logs failed executions when debug is enabled', () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };

      new Try(throwingFunction, params).debug().value();

      expect(consoleSpy).toHaveBeenCalledWith(new Error('boom'));
    });

    it('keeps failed executions silent when debug is explicitly disabled', () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };

      new Try(throwingFunction, params).debug(false).value();

      expect(consoleSpy).not.toHaveBeenCalled();
    });

    it('logs finally callback failures when debug is enabled', () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };
      const throwingFinally = () => {
        throw new Error('finally error');
      };

      withFinally(
        new Try(successfulFunction, params).debug(),
        throwingFinally,
      ).value();

      expect(consoleSpy).toHaveBeenCalledWith(
        'Error in finally callback',
        new Error('finally error'),
      );
    });

    it('keeps finally callback failures silent by default', () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };
      const throwingFinally = () => {
        throw new Error('finally error');
      };

      withFinally(new Try(successfulFunction, params), throwingFinally).value();

      expect(consoleSpy).not.toHaveBeenCalled();
    });

    it('logs failures when a runtime condition enables debug', () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };
      const isDevelopment = true;

      new Try(throwingFunction, params).debug(isDevelopment).value();

      expect(consoleSpy).toHaveBeenCalledWith(new Error('boom'));
    });

    it('labels breadcrumbs from unnamed callbacks as anonymous', () => {
      const params = { parameterKey: 'beta' };

      new Try((_data: Record<string, unknown>) => {
        throw new Error('anonymous error');
      }, params)
        .debug(false)
        .breadcrumbs(['parameterKey'])
        .value();

      expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'Calling anonymous function',
          data: {
            parameterKey: 'beta',
          },
        }),
      );
    });

    it('runs a promise-starting finally callback after success', () => {
      const params = { parameterKey: 'alpha' };
      const finallySpy = vi.fn();
      let asyncCallbackResolved = false;

      const asyncFinally = () => {
        new Promise((resolve) => setTimeout(resolve, 10));
        asyncCallbackResolved = true;
        finallySpy();
      };

      withFinally(new Try(successfulFunction, params), asyncFinally).unwrap();

      expect(asyncCallbackResolved).toBe(true);
      expect(finallySpy).toHaveBeenCalledTimes(1);
    });

    it('runs a promise-starting finally callback after failure', () => {
      const params = { parameterKey: 'alpha' };
      const finallySpy = vi.fn();
      let asyncCallbackResolved = false;

      const asyncFinally = () => {
        new Promise((resolve) => setTimeout(resolve, 10));
        asyncCallbackResolved = true;
        finallySpy();
      };

      expect(() => {
        withFinally(
          new Try(throwingFunction, params).debug(false),
          asyncFinally,
        ).unwrap();
      }).toThrow('boom');
      expect(asyncCallbackResolved).toBe(true);
      expect(finallySpy).toHaveBeenCalledTimes(1);
    });

    it('logs thrown promise-starting finally callbacks when debug is enabled', () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };

      const throwingAsyncFinally = () => {
        new Promise((resolve) => setTimeout(resolve, 5));
        throw new Error('async finally error');
      };

      withFinally(
        new Try(successfulFunction, params).debug(),
        throwingAsyncFinally,
      ).value();

      expect(consoleSpy).toHaveBeenCalledWith(
        'Error in finally callback',
        new Error('async finally error'),
      );
    });

    it('keeps thrown promise-starting finally callbacks silent without debug', () => {
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const params = { parameterKey: 'alpha' };

      const throwingAsyncFinally = () => {
        new Promise((resolve) => setTimeout(resolve, 5));
        throw new Error('async finally error');
      };

      withFinally(
        new Try(successfulFunction, params).debug(false),
        throwingAsyncFinally,
      ).value();

      expect(consoleSpy).not.toHaveBeenCalled();
    });

    describe('.result() method', () => {
      it('returns a success result with the function value', () => {
        const params = { parameterKey: 'alpha' };

        const result = new Try(successfulFunction, params).result();

        expect(result).toEqual({
          success: true,
          value: { ok: true, ...params },
        });
      });

      it('returns a failure result with the original error', () => {
        const params = { parameterKey: 'alpha' };

        const result = new Try(throwingFunction, params).debug(false).result();

        expect(result).toEqual({
          success: false,
          error: new Error('boom'),
        });
      });

      it('skips reporting when result() has no report configuration', () => {
        const params = { parameterKey: 'alpha' };

        new Try(throwingFunction, params).debug(false).result();

        expect(Sentry.captureException).not.toHaveBeenCalled();
        expect(Sentry.addBreadcrumb).not.toHaveBeenCalled();
      });

      it('emits breadcrumbs without reporting when result() has no report configuration', () => {
        const params = { parameterKey: 'alpha' };

        new Try(throwingFunction, params)
          .debug(false)
          .breadcrumbs(['parameterKey'])
          .result();

        expect(Sentry.addBreadcrumb).toHaveBeenCalledTimes(1);
        expect(Sentry.captureException).not.toHaveBeenCalled();
      });

      it('narrows a successful result through its discriminant', () => {
        const params = { parameterKey: 'alpha' };

        const result = new Try(successfulFunction, params).result();

        if (result.success) {
          expect(result.value).toEqual({ ok: true, ...params });
          // TypeScript should know that result.error doesn't exist here
          expect('error' in result).toBe(false);
        } else {
          // This branch shouldn't execute for successful function
          expect(true).toBe(false);
        }
      });

      it('exposes the error branch for guarded result access', () => {
        const params = { parameterKey: 'alpha' };

        const result = new Try(throwingFunction, params).debug(false).result();

        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.message).toBe('boom');
          // TypeScript should know that result.value doesn't exist here
          expect('value' in result).toBe(false);
        }
      });

      it('runs finally callbacks when result() consumes the execution', () => {
        const params = { parameterKey: 'alpha' };
        const finallySpy = vi.fn();

        const result = withFinally(
          new Try(successfulFunction, params),
          finallySpy,
        ).result();

        expect(result.success).toBe(true);
        expect(finallySpy).toHaveBeenCalledTimes(1);
      });

      it('reuses the cached result across repeated calls', () => {
        const params = { parameterKey: 'alpha' } as const;
        const fnSpy = vi.fn((_params) => ({ cached: true }));

        const tryInstance = new Try(fnSpy, params);

        const result1 = tryInstance.result();
        const result2 = tryInstance.result();

        expect(fnSpy).toHaveBeenCalledTimes(1);
        expect(result1).toBe(result2); // Same object reference
        expect(result1.success).toBe(true);
        if (result1.success) {
          expect(result1.value).toEqual({ cached: true });
        }
      });

      it('exports TryResult for explicitly typed results', () => {
        const params = { parameterKey: 'alpha' };

        // This test verifies that TryResult type is properly exported
        const result: TryResult<{ ok: boolean }> = new Try(
          successfulFunction,
          params,
        ).result();

        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.value).toEqual({ ok: true, ...params });
        }
      });
    });

    describe('tags() method with different execution modes', () => {
      it('includes configured tags when value() reports a failure', () => {
        const params = { parameterKey: 'alpha' };

        const result = new Try(throwingFunction, params)
          .debug(false)
          .report('failed')
          .tags({ component: 'test', version: '1.0' })
          .value();

        expect(result).toBe(undefined);

        const expectedError = new Error('failed');
        expectedError.cause = new Error('boom');

        expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
          tags: {
            library: '@power-rent/try-catch',
            component: 'test',
            version: '1.0',
          },
        });
      });

      it('preserves a successful result when tags are configured', () => {
        const params = { parameterKey: 'alpha' };

        const result = new Try(successfulFunction, params)
          .tags({ component: 'test', version: '1.0' })
          .result();

        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.value).toEqual({ ok: true, ...params });
        }

        // tags() with .result() should not report to Sentry
        expect(Sentry.captureException).not.toHaveBeenCalled();
      });

      it('combines tags across mixed chain order before reporting', () => {
        const params = { parameterKey: 'alpha' };

        expect(() => {
          new Try(throwingFunction, params)
            .tags({ component: 'payment' })
            .debug(false)
            .tag('operation', 'charge')
            .report('failed')
            .tags({ version: '2.0' })
            .unwrap();
        }).toThrow('failed');

        const expectedError = new Error('failed');
        expectedError.cause = new Error('boom');

        expect(Sentry.captureException).toHaveBeenCalledWith(expectedError, {
          tags: {
            library: '@power-rent/try-catch',
            component: 'payment',
            operation: 'charge',
            version: '2.0',
          },
        });
      });
    });
  });

  describe('non-Error throwables (type contract + safe normalization)', () => {
    // Sync-throwing fns exercise the synchronous catch path (terminals resolve
    // synchronously); async-throwing fns exercise the Promise-rejection path.
    // Both run the caught value through the same guarded normalizer.
    const throwingSync = (value: unknown) =>
      new Try(() => {
        throw value;
      });
    const throwingAsync = (value: unknown) =>
      new Try(async () => {
        throw value;
      });

    it('normalizes a thrown string to an Error in both sync and async paths', async () => {
      const syncError = throwingSync('sync string').error();
      const asyncError = await throwingAsync('async string').error();
      expect(syncError).toBeInstanceOf(Error);
      expect(syncError?.message).toBe('sync string');
      expect(asyncError).toBeInstanceOf(Error);
      expect(asyncError?.message).toBe('async string');
    });

    it('survives non-stringifiable throwables without re-throwing', async () => {
      // String(Object.create(null)) throws "Cannot convert object to primitive
      // value", and a hostile toString throws too; the guarded normalizer must
      // still yield an Error and the never-throw terminals must not propagate.
      const hostile = {
        toString() {
          throw new Error('toString blew up');
        },
      };

      expect(throwingSync(Object.create(null)).error()).toBeInstanceOf(Error);
      expect(await throwingAsync(hostile).error()).toBeInstanceOf(Error);
      expect(
        throwingSync(Object.create(null)).default('fallback').value(),
      ).toBe('fallback');
    });
  });

  describe('error-like throwables (custom error preservation)', () => {
    const throwingSync = (value: unknown) =>
      new Try(() => {
        throw value;
      });
    const throwingAsync = (value: unknown) =>
      new Try(async () => {
        throw value;
      });

    it('keeps the original instance for same-realm Errors (no reconstruction)', () => {
      const original = new GraphQLError('boom');
      expect(throwingSync(original).error()).toBe(original);
    });

    it('preserves name, message, stack and custom fields of an error-like object', async () => {
      const errorLike = {
        name: 'ValidationError',
        message: 'email is invalid',
        stack: 'ValidationError: email is invalid\n    at origin',
        code: 'E_VALIDATION',
        statusCode: 422,
      };

      for (const error of [
        throwingSync(errorLike).error(),
        await throwingAsync(errorLike).error(),
      ]) {
        expect(error).toBeInstanceOf(Error);
        expect(error?.name).toBe('ValidationError');
        expect(error?.message).toBe('email is invalid');
        expect(error?.stack).toBe(errorLike.stack);
        expect((error as { code?: string }).code).toBe('E_VALIDATION');
        expect((error as { statusCode?: number }).statusCode).toBe(422);
        // Original reachable for debugging / nested cause chains.
        expect(error?.cause).toBe(errorLike);
      }
    });

    it('preserves cross-realm Errors flagged only by their toString tag', () => {
      const crossRealm = {
        [Symbol.toStringTag]: 'Error',
        name: 'RangeError',
        message: 'out of range',
      };
      const error = throwingSync(crossRealm).error();
      expect(error).toBeInstanceOf(Error);
      expect(error?.name).toBe('RangeError');
      expect(error?.message).toBe('out of range');
      expect(error?.cause).toBe(crossRealm);
    });

    it('routes a preserved name through throwThroughErrorTypes', async () => {
      Try.throwThroughErrorTypes(['ValidationError']);
      const errorLike = { name: 'ValidationError', message: 'nope' };

      await expect(
        throwingAsync(errorLike).report('failed').unwrap(),
      ).rejects.toMatchObject({ name: 'ValidationError', message: 'nope' });
    });

    it('never throws on an error-like value whose message getter throws', () => {
      const hostile = {
        name: 'HostileError',
        get message(): string {
          throw new Error('message getter blew up');
        },
      };
      const error = throwingSync(hostile).error();
      expect(error).toBeInstanceOf(Error);
      expect(error?.name).toBe('HostileError');
    });
  });

  describe('hostile throwables — never-throw + Error-contract hardening', () => {
    const throwingSync = (value: unknown) =>
      new Try(() => {
        throw value;
      });
    const throwingAsync = (value: unknown) =>
      new Try(async () => {
        throw value;
      });

    it('never throws on a throwing Symbol.toStringTag getter (sync + async)', async () => {
      // The tag read in isErrorLike invokes the @@toStringTag getter; a hostile
      // one must not escape toError and break the never-throw contract.
      const hostileTagged = {
        name: 'TaggedError',
        message: 'tagged boom',
        get [Symbol.toStringTag](): string {
          throw new Error('toStringTag blew up');
        },
      };
      const syncError = throwingSync(hostileTagged).error();
      const asyncError = await throwingAsync(hostileTagged).error();
      for (const error of [syncError, asyncError]) {
        expect(error).toBeInstanceOf(Error);
        // Falls through the throwing tag to the duck-typed name/message reads.
        expect(error?.name).toBe('TaggedError');
        expect(error?.message).toBe('tagged boom');
      }
    });

    it('never throws when a thrown Proxy traps ownKeys', () => {
      const hostileProxy = new Proxy(
        { name: 'ProxyError', message: 'proxy boom' },
        {
          ownKeys() {
            throw new Error('ownKeys trap blew up');
          },
        },
      );
      const error = throwingSync(hostileProxy).error();
      expect(error).toBeInstanceOf(Error);
      expect(error?.name).toBe('ProxyError');
      expect(error?.message).toBe('proxy boom');
    });

    it('keeps the result instanceof Error when an error-like carries an own __proto__ key', () => {
      // A JSON-deserialized error-like (`throw await res.json()`) carries a real
      // own enumerable `__proto__` key. Copying it by assignment would repoint
      // the new Error's prototype (→ not instanceof Error); the normalizer must
      // skip it and copy benign fields instead.
      const fromJson = JSON.parse(
        '{"name":"DbError","message":"db boom","code":"E_DB","__proto__":{"polluted":true}}',
      );
      const error = throwingSync(fromJson).error();
      expect(error).toBeInstanceOf(Error);
      expect(Object.getPrototypeOf(error)).toBe(Error.prototype);
      expect(error?.name).toBe('DbError');
      expect(error?.message).toBe('db boom');
      expect((error as { code?: string }).code).toBe('E_DB');
      // No global prototype pollution from the malicious key.
      expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
    });

    it('does not let an own constructor key shadow the Error constructor', () => {
      const fromJson = JSON.parse(
        '{"name":"X","message":"m","constructor":"pwned"}',
      );
      const error = throwingSync(fromJson).error();
      expect(error).toBeInstanceOf(Error);
      expect(error?.constructor).toBe(Error);
    });
  });

  describe('breadcrumbs + report — Next.js double-add regression', () => {
    // The original bug: the nextjs reporter re-added breadcrumbs the core had
    // already added, so a reported failure emitted each breadcrumb twice. This
    // locks in exactly one addBreadcrumb and one captureException per report.
    const reportingAttempt = () =>
      new Try(
        async (_params: { id: number }): Promise<never> => {
          throw new Error('boom');
        },
        { id: 7 },
      )
        .breadcrumbs(['id'])
        .report('failed');
    const expectedBreadcrumb = {
      message: 'Calling anonymous function',
      data: { id: 7 },
    };
    const expectReportedOnce = () => {
      expect(Sentry.addBreadcrumb).toHaveBeenCalledTimes(1);
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    };

    it('adds the breadcrumb exactly once with report on .value()', async () => {
      await reportingAttempt().value();
      expect(Sentry.addBreadcrumb).toHaveBeenCalledTimes(1);
      expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(expectedBreadcrumb);
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    });

    it('adds the breadcrumb exactly once with report on .unwrap()', async () => {
      await expect(reportingAttempt().unwrap()).rejects.toThrow('failed');
      expect(Sentry.addBreadcrumb).toHaveBeenCalledTimes(1);
      expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(expectedBreadcrumb);
      expect(Sentry.captureException).toHaveBeenCalledTimes(1);
    });

    it('reports once when .value() runs twice on one instance', async () => {
      const attempt = reportingAttempt();

      await attempt.value();
      await attempt.value();

      expectReportedOnce();
    });

    it('reports once when .value() precedes .error() on one instance', async () => {
      // The reuse pattern the README documents: read the value, then read the
      // error off the same attempt. One failure must stay one Sentry event.
      const attempt = reportingAttempt();

      const value = await attempt.value();
      const error = await attempt.error();

      expect(value).toBe(undefined);
      expect(error?.message).toBe('boom');
      expectReportedOnce();
    });

    it('reports once when .value() precedes .unwrap() on one instance', async () => {
      const attempt = reportingAttempt();

      await attempt.value();
      await expect(attempt.unwrap()).rejects.toThrow('failed');

      expectReportedOnce();
    });

    it('reports once when a sync failure runs .value() twice', () => {
      const attempt = new Try(
        (_params: { id: number }): never => {
          throw new Error('boom');
        },
        { id: 7 },
      )
        .breadcrumbs(['id'])
        .report('failed');

      attempt.value();
      attempt.value();

      expectReportedOnce();
    });
  });

  describe('reporter failures', () => {
    // A reporter is a side channel. When it throws, the terminal still keeps
    // its never-throw contract and still returns the original failure.
    const throwingReporter = {
      report: () => {
        throw new Error('reporter down');
      },
      addBreadcrumbs: () => {
        throw new Error('breadcrumbs down');
      },
      createWrappedError: (error: Error, message: string) => {
        const wrapped = new Error(message);
        wrapped.cause = error;
        return wrapped;
      },
    };
    const originalReporter = Try.getDefaultReporter();
    const failingAttempt = () =>
      new Try(
        async (_params: { id: number }): Promise<never> => {
          throw new Error('boom');
        },
        { id: 7 },
      )
        .breadcrumbs(['id'])
        .report('failed');

    afterEach(() => {
      Try.setDefaultReporter(originalReporter);
    });

    it('value() returns undefined when the reporter throws', async () => {
      Try.setDefaultReporter(throwingReporter);
      await expect(failingAttempt().value()).resolves.toBe(undefined);
    });

    it('error() returns the original error when the reporter throws', async () => {
      Try.setDefaultReporter(throwingReporter);
      const error = await failingAttempt().error();
      expect(error?.message).toBe('boom');
    });

    it('result() returns the original error when the reporter throws', async () => {
      Try.setDefaultReporter(throwingReporter);
      const result = await failingAttempt().result();
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.message).toBe('boom');
      }
    });

    it('unwrap() throws the wrapped original error, not the reporter error', async () => {
      Try.setDefaultReporter(throwingReporter);
      await expect(failingAttempt().unwrap()).rejects.toThrow('failed');
    });

    it('sync value() returns undefined when the reporter throws', () => {
      Try.setDefaultReporter(throwingReporter);
      const value = new Try(
        (_params: { id: number }): never => {
          throw new Error('boom');
        },
        { id: 7 },
      )
        .report('failed')
        .value();
      expect(value).toBe(undefined);
    });

    it('value() returns undefined when breadcrumbs are configured without report', async () => {
      Try.setDefaultReporter(throwingReporter);
      const value = await new Try(
        async (_params: { id: number }): Promise<never> => {
          throw new Error('boom');
        },
        { id: 7 },
      )
        .breadcrumbs(['id'])
        .value();
      expect(value).toBe(undefined);
    });

    it('unwrap() falls back to a plain wrap when createWrappedError throws', async () => {
      Try.setDefaultReporter({
        ...throwingReporter,
        createWrappedError: () => {
          throw new Error('wrap down');
        },
      });
      const original = new Error('boom');
      await expect(
        new Try(async (): Promise<never> => {
          throw original;
        })
          .report('failed')
          .unwrap(),
      ).rejects.toMatchObject({ message: 'failed', cause: original });
    });

    it('value() returns undefined when only report() throws', async () => {
      Try.setDefaultReporter({
        ...throwingReporter,
        addBreadcrumbs: () => {},
      });
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      await expect(failingAttempt().debug().value()).resolves.toBe(undefined);
      expect(consoleSpy).toHaveBeenCalledWith(
        'Error in reporter',
        new Error('reporter down'),
      );
    });

    it('logs the reporter error even when debug is not enabled', async () => {
      Try.setDefaultReporter(throwingReporter);
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      await failingAttempt().value();

      expect(consoleSpy).toHaveBeenCalledWith(
        'Error in reporter',
        new Error('breadcrumbs down'),
      );
    });

    it('logs a reporter report() failure even when debug is not enabled', async () => {
      Try.setDefaultReporter({
        ...throwingReporter,
        addBreadcrumbs: () => {},
      });
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});

      await failingAttempt().value();

      expect(consoleSpy).toHaveBeenCalledWith(
        'Error in reporter',
        new Error('reporter down'),
      );
    });

    it('keeps the never-throw contract when console.error throws', async () => {
      Try.setDefaultReporter(throwingReporter);
      vi.spyOn(console, 'error').mockImplementation(() => {
        throw new Error('console down');
      });

      await expect(failingAttempt().value()).resolves.toBe(undefined);
      await expect(failingAttempt().unwrap()).rejects.toThrow('failed');
    });
  });

  describe('this binding of the wrapped function', () => {
    function recordThis(this: unknown): unknown {
      return this;
    }

    it('calls a sync function with undefined as this, not the Try instance', () => {
      const attempt = new Try(recordThis);
      expect(attempt.value()).toBeUndefined();
    });

    it('calls an async function with undefined as this, not the Try instance', async () => {
      const attempt = new Try(async function (this: unknown) {
        return this === undefined ? 'undefined' : 'bound';
      });
      await expect(attempt.value()).resolves.toBe('undefined');
    });
  });

  describe('Promise-returning non-async functions', () => {
    it('non-async fn returning a Promise is NOT thenable', () => {
      function returnsPromise(): Promise<number> {
        return Promise.resolve(42);
      }

      const t = new Try(returnsPromise);
      expect('then' in t).toBe(false);
    });

    it('await on non-async Try does not execute the wrapped fn (no side effects)', async () => {
      let calls = 0;
      function returnsPromise(): Promise<number> {
        calls += 1;
        return Promise.resolve(42);
      }

      const t = new Try(returnsPromise);
      const awaited = await t;

      expect(awaited).toBe(t);
      expect(calls).toBe(0);
    });

    it('Promise-returning sync fn is consumed via .unwrap() / .value()', async () => {
      function returnsPromise(): Promise<number> {
        return Promise.resolve(42);
      }
      function returnsRejectedPromise(): Promise<number> {
        return Promise.reject(new Error('boom'));
      }

      await expect(new Try(returnsPromise).unwrap()).resolves.toBe(42);
      await expect(
        new Try(returnsRejectedPromise).default(-1).value(),
      ).resolves.toBe(-1);
    });

    it('await still yields the Try instance for truly synchronous fn', async () => {
      function syncFn(): number {
        return 42;
      }

      const t = new Try(syncFn);
      const awaited = await t;

      expect(awaited).toBe(t);
    });
  });

  describe('.default() shares exec state with parent', () => {
    it('does not re-invoke fn when both parent and child are read', async () => {
      const fn = vi.fn(async (n: number) => n * 2);

      const parent = new Try(fn, 5);
      const child = parent.default(-1);

      const parentValue = await parent.value();
      const childValue = await child.value();

      expect(parentValue).toBe(10);
      expect(childValue).toBe(10);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('child returns parent.value() on success even when default is set', async () => {
      const fn = vi.fn((n: number) => n + 1);

      const parent = new Try(fn, 41);
      const child = parent.default(-1);

      expect(child.value()).toBe(42);
      expect(parent.value()).toBe(42);
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('child default value is used when parent fn throws (sync)', () => {
      const fn = vi.fn((_n: number) => {
        throw new Error('boom');
      });

      const parent = new Try(fn, 1);
      const child = parent.default('fallback');

      expect(child.value()).toBe('fallback');
      // Trigger parent; should reuse cached error result without re-running fn.
      expect(parent.value()).toBeUndefined();
      expect(fn).toHaveBeenCalledTimes(1);
    });

    it('child default value is used when parent fn rejects (async)', async () => {
      const fn = vi.fn(async (_n: number) => {
        throw new Error('boom');
      });

      const parent = new Try(fn, 1);
      const child = parent.default('fallback');

      await expect(child.value()).resolves.toBe('fallback');
      await expect(parent.value()).resolves.toBeUndefined();
      expect(fn).toHaveBeenCalledTimes(1);
    });
  });

  describe('non-Error normalization (DIAG-01)', () => {
    it('sync: thrown string is normalized to Error with cause', async () => {
      const result = new Try(() => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw 'oops';
      }).result();
      expect(result).not.toBeInstanceOf(Promise);
      const r = result as { success: false; error: Error };
      expect(r.error).toBeInstanceOf(Error);
      expect(r.error.message).toBe('oops');
      expect(r.error.cause).toBe('oops');
    });

    it('sync: thrown number is normalized to Error with cause', () => {
      const result = new Try(() => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw 42;
      }).result();
      const r = result as { success: false; error: Error };
      expect(r.error).toBeInstanceOf(Error);
      expect(r.error.message).toBe('42');
      expect(r.error.cause).toBe(42);
    });

    it('sync: thrown plain object is normalized to Error with cause', () => {
      const obj = { code: 42 };
      const result = new Try(() => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw obj;
      }).result();
      const r = result as { success: false; error: Error };
      expect(r.error).toBeInstanceOf(Error);
      expect(r.error.message).toBe('[object Object]');
      expect(r.error.cause).toBe(obj);
    });

    it('async: rejected string is normalized to Error with cause', async () => {
      const result = await new Try(async () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        throw 'oops';
      }).result();
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBeInstanceOf(Error);
        expect(result.error.message).toBe('oops');
        expect(result.error.cause).toBe('oops');
      }
    });

    it('sync: real Error passes through unchanged (no re-wrap)', () => {
      const real = new Error('real');
      const result = new Try(() => {
        throw real;
      }).result();
      const r = result as { success: false; error: Error };
      expect(r.error).toBe(real);
      expect(r.error.message).toBe('real');
    });

    it('async: real Error passes through unchanged', async () => {
      const real = new Error('real');
      const result = await new Try(async () => {
        throw real;
      }).result();
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error).toBe(real);
        expect(result.error.message).toBe('real');
      }
    });
  });

  describe('breadcrumb consistency', () => {
    let mockAddBreadcrumbs: import('../core/reporter').Reporter['addBreadcrumbs'];
    let savedReporter: import('../core/reporter').Reporter;

    beforeEach(() => {
      savedReporter = Try.getDefaultReporter();
      mockAddBreadcrumbs = vi.fn();
      Try.setDefaultReporter({
        report: vi.fn(),
        addBreadcrumbs: mockAddBreadcrumbs,
        createWrappedError: (error: Error, message: string) => {
          const w = new Error(message);
          w.cause = error;
          w.stack = error.stack;
          return w;
        },
      });
    });

    afterEach(() => {
      Try.setDefaultReporter(savedReporter);
    });

    it('async unwrap: breadcrumbs called once when .breadcrumbs() configured', async () => {
      await expect(
        new Try(
          async (_p: { x: number }) => {
            throw new Error('boom');
          },
          { x: 1 },
        )
          .breadcrumbs(['x'])
          .unwrap(),
      ).rejects.toThrow('boom');
      expect(mockAddBreadcrumbs).toHaveBeenCalledTimes(1);
    });

    it('sync unwrap: breadcrumbs called once when .breadcrumbs() configured', () => {
      expect(() =>
        new Try(
          (_p: { x: number }) => {
            throw new Error('boom');
          },
          { x: 1 },
        )
          .breadcrumbs(['x'])
          .unwrap(),
      ).toThrow('boom');
      expect(mockAddBreadcrumbs).toHaveBeenCalledTimes(1);
    });

    it('async error(): breadcrumbs called once; returns normalized Error', async () => {
      const err = await new Try(
        async (_p: { x: number }) => {
          throw new Error('boom');
        },
        { x: 1 },
      )
        .breadcrumbs(['x'])
        .error();
      expect(mockAddBreadcrumbs).toHaveBeenCalledTimes(1);
      expect(err).toBeInstanceOf(Error);
    });

    it('sync error(): breadcrumbs called once; returns normalized Error', () => {
      const err = new Try(
        (_p: { x: number }) => {
          throw new Error('boom');
        },
        { x: 1 },
      )
        .breadcrumbs(['x'])
        .error();
      expect(mockAddBreadcrumbs).toHaveBeenCalledTimes(1);
      expect(err).toBeInstanceOf(Error);
    });

    it('result(): breadcrumbs called once on failure', async () => {
      const r = await new Try(
        async (_p: { x: number }) => {
          throw new Error('boom');
        },
        { x: 1 },
      )
        .breadcrumbs(['x'])
        .result();
      expect(r.success).toBe(false);
      expect(mockAddBreadcrumbs).toHaveBeenCalledTimes(1);
    });

    it('.report().breadcrumbs(): addBreadcrumbs called exactly once total (no double-add)', async () => {
      await expect(
        new Try(
          async (_p: { x: number }) => {
            throw new Error('boom');
          },
          { x: 1 },
        )
          .report('msg')
          .breadcrumbs(['x'])
          .unwrap(),
      ).rejects.toThrow();
      expect(mockAddBreadcrumbs).toHaveBeenCalledTimes(1);
    });

    it('no .breadcrumbs(): addBreadcrumbs NEVER called', async () => {
      await new Try(async () => {
        throw new Error('boom');
      }).result();
      expect(mockAddBreadcrumbs).not.toHaveBeenCalled();
    });
  });
});
