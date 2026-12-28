import { useMemo } from 'react';
import type { CityLayout } from '../city/layout.ts';
import { HORIZON } from './theme.ts';

export type Fog = ReturnType<typeof useFog>;

/** Fog uniforms, scaled so that the far side of any city is hazy but still visible. */
export function useFog(layout: CityLayout) {
  return useMemo(() => ({
    uFogColor: { value: HORIZON },
    uFogDensity: { value: 0.27 / Math.max(layout.width, 80) },
  }), [layout]);
}
