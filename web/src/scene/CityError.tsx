import { useState } from 'react';
import { describe } from './ErrorBoundary.tsx';

/** Whether the browser gives out WebGL 2 contexts. Hands the one it tries back at once, as their number is limited. */
export function hasWebGL2(canvas: Pick<HTMLCanvasElement, 'getContext'> = document.createElement('canvas')): boolean {
  const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null;
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return gl !== null;
}

/** Shown in place of a city that failed. Blames WebGL 2 only when it really is missing. */
export function CityError({ error }: { error: unknown }) {
  const [supported] = useState(() => hasWebGL2());
  if (!supported) {
    return <p className="error city-error" role="alert">The city could not be drawn. It needs WebGL 2; check that hardware acceleration is on in your browser.</p>;
  }
  return (
    <div className="error city-error" role="alert">
      <p>The city stopped because of an error. The browser console has the details.</p>
      <p><code>{describe(error)}</code></p>
      {/* Loads the whole page again: that also brings fresh code and a fresh graphics context. The address keeps the city. */}
      <button onClick={() => location.reload()}>Reload city</button>
    </div>
  );
}
