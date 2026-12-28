import { type RenderCallback, useFrame as useFiberFrame } from '@react-three/fiber';
import { useState } from 'react';

/**
 * Like useFrame of React Three Fiber, but an error in the callback reaches the nearest error boundary.
 * Otherwise it would be thrown again on every frame, and the picture would freeze without a word.
 */
export function useFrame(callback: RenderCallback): void {
  const [caught, setCaught] = useState<{ error: unknown } | null>(null);
  if (caught) throw caught.error;
  useFiberFrame((...args) => {
    try {
      callback(...args);
    } catch (error) {
      setCaught({ error });
    }
  });
}
