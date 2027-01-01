// React's output as text, for tests that read a screen without a page (not a test file itself).
//
// It is the React that players get, as `vite build` puts in: node by itself gets the one for development, which records
// a stack for every element it makes, and so took a fifth of these tests' time. React looks at this once, as it loads,
// so tests get it from here only. (The dev server, `mise run serve`, has the other one, with its warnings.)
import assert from 'node:assert/strict';
import type { ComponentType } from 'react';

process.env.NODE_ENV = 'production';
const { createElement } = await import('react');
const { renderToStaticMarkup } = await import('react-dom/server');
assert.ok(
  !('_store' in createElement('i')),
  'React for development is loaded: something imported react before integration/support/react.ts',
);

/** The HTML of a component with these props. */
export const htmlOf = <P extends object>(component: ComponentType<P>, props: P): string =>
  renderToStaticMarkup(createElement(component, props));
