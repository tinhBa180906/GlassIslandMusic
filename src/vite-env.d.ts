/// <reference types="vite/client" />

declare module "node:test" {
  export default function test(
    name: string,
    fn: () => void | Promise<void>,
  ): void;
}

declare module "node:assert/strict" {
  interface StrictAssert {
    equal<T>(actual: unknown, expected: T, message?: string): asserts actual is T;
    deepEqual<T>(actual: unknown, expected: T, message?: string): void;
    ok(value: unknown, message?: string): asserts value;
    throws(fn: () => unknown, error?: ErrorConstructor | RegExp, message?: string): void;
  }
  const strictAssert: StrictAssert;
  export default strictAssert;
}
