// Browsers that keep nothing, for the tests of storage.
import { clearReports } from './fakes/reports.ts'; // (first: see there)
import { afterEach, beforeEach, type TestContext } from 'node:test';
import { whenNotKept, type Where } from '../../../src/browser/storage.ts';
import { reportNotKept } from '../../../src/telemetry/telemetry.ts';

beforeEach(clearReports);
afterEach(() => whenNotKept(reportNotKept)); // (the next test is another visit, set up as the game sets it up)

/** The browser's storage is this, or can't even be looked at. */
export function storageIs(t: TestContext, get: () => unknown, where: Where = 'localStorage'): void {
  const before = Object.getOwnPropertyDescriptor(globalThis, where);
  Object.defineProperty(globalThis, where, { configurable: true, get });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, where, before);
    else Reflect.deleteProperty(globalThis, where);
  });
}

/** The browser's storage holds this and has no room for more. */
export function full(t: TestContext, holds: Record<string, string> = {}, where?: Where): void {
  const storage = Object.create({
    getItem: () => null,
    setItem() {
      throw new DOMException('Over the quota.', 'QuotaExceededError');
    },
    removeItem() {},
  });
  storageIs(t, () => Object.assign(storage, holds), where);
}
