import { type CityGraph, OTHER_LANGUAGE, type ShapeId } from '@codeverse/shared';
import { useEffect, useMemo } from 'react';
import { Color, InstancedBufferAttribute, ShaderMaterial } from 'three';
import type { Building, CityLayout } from '../city/layout.ts';
import type { Focus } from '../city/traffic.ts';
import type { Atmosphere } from './atmosphere.ts';
import { setInstances } from './instances.ts';
import { buildingFragment, buildingVertex } from './shaders.ts';
import { buildingShape, isRound } from './shapes.ts';
import { INCOMING, OUTGOING, WINDOWS } from './theme.ts';

interface Props {
  layout: CityLayout;
  languages: CityGraph['languages'];
  atmosphere: Atmosphere;
  /** Shared uniform holding the index of the hovered building, so hovering redraws nothing in React. */
  hovered: { value: number };
  /** The selected building is drawn by the x-ray, so it is left out here. */
  xray: boolean;
  selected: number;
  focus: Focus | null;
}

/** Values of iFocus in the shader. */
const Role = { dimmed: 0, normal: 1, incoming: 2, outgoing: 3, selected: 4 } as const;

/** All buildings: one draw call per silhouette. */
export function Buildings({ layout, languages, atmosphere, hovered, xray, selected, focus }: Props) {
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
        uniforms: {
          ...atmosphere, uIncoming: { value: new Color(INCOMING) }, uOutgoing: { value: new Color(OUTGOING) }, uHover: hovered, uRound: { value: isRound(shape) ? 1 : 0 }, uWindow: { value: WINDOWS[shape] },
        },
      });
      const roles = new InstancedBufferAttribute(new Float32Array(items.length).fill(Role.normal), 1);
      geometry.setAttribute('iFocus', roles);
      return { shape, geometry, material, roles, indices: items.map((item) => item.index) };
    });
  }, [layout, languages, atmosphere, hovered]);
  useEffect(() => () => meshes.forEach(({ geometry, material }) => { geometry.dispose(); material.dispose(); }), [meshes]);
  useEffect(() => {
    const outgoing = new Set(focus?.outgoing.map((trip) => trip.target));
    for (const { roles, indices } of meshes) {
      indices.forEach((index, i) => {
        roles.array[i] = !focus ? Role.normal : index === selected ? (xray ? Role.selected : Role.normal)
          : outgoing.has(index) ? Role.outgoing : focus.neighbors.has(index) ? Role.incoming : Role.dimmed;
      });
      roles.needsUpdate = true;
    }
  }, [meshes, focus, selected, xray]);
  return meshes.map(({ shape, geometry, material }) => <mesh key={shape} geometry={geometry} material={material} frustumCulled={false} />);
}
