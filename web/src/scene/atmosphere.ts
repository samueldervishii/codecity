import { useMemo } from 'react';
import type { CityLayout } from '../city/layout.ts';
import { HORIZON } from './theme.ts';

export type Atmosphere = ReturnType<typeof useAtmosphere>;

/** Uniforms shared by everything in the scene. Fog scales with the city, so its far side is hazy but visible. */
export function useAtmosphere(layout: CityLayout) {
  return useMemo(() => ({
    uFogColor: { value: HORIZON },
    uFogDensity: { value: 0.27 / Math.max(layout.width, 80) },
    uDim: { value: 1 },
    uTime: { value: 0 },
  }), [layout]);
}
