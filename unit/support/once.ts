// For tests that look at one slow run.

/** Makes a thing when it is first asked for, and then gives the same one: for tests that look at one slow run. */
export function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
}
