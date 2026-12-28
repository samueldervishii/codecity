import { useThree } from '@react-three/fiber';
import { useEffect, useState } from 'react';

/** Milliseconds the browser gets to bring a lost context back by itself. */
const PATIENCE = 2500;
const MAX_REBUILDS = 3;

interface Props {
  /** How often the canvas has been replaced for this city. */
  rebuilds: number;
  onLost: (lost: boolean) => void;
  /** Asks for a new canvas, with a new context. */
  onRebuild: () => void;
}

/**
 * Watches for a lost WebGL context, for example after a driver reset or when other pages use too many.
 * Three.js uploads everything again when the browser restores the context. When it does not, the canvas is replaced.
 */
export function ContextKeeper({ rebuilds, onLost, onRebuild }: Props) {
  const canvas = useThree((state) => state.gl.domElement);
  const [gone, setGone] = useState(false);
  if (gone) throw new Error('The browser keeps taking the graphics context away.');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const lost = () => {
      console.warn('The WebGL context was lost. Waiting for the browser to restore it.');
      onLost(true);
      clearTimeout(timer);
      timer = setTimeout(() => {
        onLost(false);
        if (rebuilds < MAX_REBUILDS) onRebuild();
        else setGone(true);
      }, PATIENCE);
    };
    const restored = () => {
      clearTimeout(timer);
      onLost(false);
    };
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);
    return () => {
      clearTimeout(timer);
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
    };
  }, [canvas, rebuilds, onLost, onRebuild]);
  return null;
}
