import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { CityError, hasWebGL2 } from '../src/scene/CityError.tsx';

const canvas = (context: unknown) => ({ getContext: vi.fn(() => context) }) as unknown as HTMLCanvasElement;
const show = (context: unknown, error: unknown) => {
  vi.stubGlobal('document', { createElement: () => canvas(context) });
  return renderToStaticMarkup(createElement(CityError, { error }));
};
afterEach(() => vi.unstubAllGlobals());

it('shows the real error and a way to reload while WebGL 2 works', () => {
  const html = show({ getExtension: () => null }, new ReferenceError('pick is not defined'));
  expect(html).toContain('ReferenceError: pick is not defined');
  expect(html).toContain('Reload city');
  expect(html).not.toContain('WebGL');
});

it('blames WebGL 2 only when the browser has none', () => {
  expect(show(null, new Error('Error creating WebGL context.'))).toContain('It needs WebGL 2');
});

it('hands the context it tried back, because browsers allow only a few', () => {
  const loseContext = vi.fn();
  expect(hasWebGL2(canvas({ getExtension: () => ({ loseContext }) }))).toBe(true);
  expect(loseContext).toHaveBeenCalledOnce();
});
