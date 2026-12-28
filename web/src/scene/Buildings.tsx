import { type CityGraph, OTHER_LANGUAGE, type ShapeId } from '@codeverse/shared';
import { useEffect, useMemo } from 'react';
import { Color, ShaderMaterial } from 'three';
import type { Building, CityLayout } from '../city/layout.ts';
import type { Fog } from './fog.ts';
import { setInstances } from './instances.ts';
import { buildingFragment, buildingVertex } from './shaders.ts';
import { buildingShape, isRound } from './shapes.ts';
import { WINDOWS } from './theme.ts';

interface Props {
  layout: CityLayout;
  languages: CityGraph['languages'];
  fog: Fog;
  /** Shared uniform holding the index of the hovered building, so hovering redraws nothing in React. */
  hovered: { value: number };
}

/** All buildings: one draw call per silhouette. */
export function Buildings({ layout, languages, fog, hovered }: Props) {
  const meshes = useMemo(() => {
    const styles = new Map([OTHER_LANGUAGE, ...languages].map((l) => [l.id, { shape: l.shape, color: new Color(l.color) }]));
    const other = styles.get(OTHER_LANGUAGE.id)!;
    const groups = new Map<ShapeId, { building: Building; index: number; color: Color }[]>();
    layout.buildings.forEach((building, index) => {
      const { shape, color } = styles.get(building.language) ?? other;
      const group = groups.get(shape) ?? [];
      group.push({ building, index, color });
      groups.set(shape, group);
    });
    return [...groups].map(([shape, items]) => {
      const geometry = buildingShape(shape);
      setInstances(geometry, items, {
        iPosition: ({ building: b }) => [b.x, b.y, b.z],
        iSize: ({ building: b }) => [b.width, b.height, b.depth],
        iColor: ({ color }) => color.toArray(),
        // 24 bits are what a float holds exactly.
        iInfo: ({ building: b, index }) => [b.seed & 0xffffff, b.lit ? 1 : 0, index],
      });
      const material = new ShaderMaterial({
        vertexShader: buildingVertex, fragmentShader: buildingFragment,
        uniforms: { ...fog, uHover: hovered, uRound: { value: isRound(shape) ? 1 : 0 }, uWindow: { value: WINDOWS[shape] } },
      });
      return { shape, geometry, material };
    });
  }, [layout, languages, fog, hovered]);
  useEffect(() => () => meshes.forEach(({ geometry, material }) => { geometry.dispose(); material.dispose(); }), [meshes]);
  return meshes.map(({ shape, geometry, material }) => <mesh key={shape} geometry={geometry} material={material} frustumCulled={false} />);
}
