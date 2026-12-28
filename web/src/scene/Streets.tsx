import { useEffect, useMemo } from 'react';
import { AdditiveBlending, type BufferGeometry, DoubleSide, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial } from 'three';
import type { CityLayout } from '../city/layout.ts';
import type { StreetPlan } from '../city/lanes.ts';
import type { Atmosphere } from './atmosphere.ts';
import { setInstances } from './instances.ts';
import { boxes } from './parts.ts';
import { lamps, roadMesh } from './roadMesh.ts';
import * as shaders from './streetShaders.ts';

interface Props { layout: CityLayout; streets: StreetPlan; loads: Uint32Array; atmosphere: Atmosphere }

/** Asphalt, pavements, street lamps and doors. */
export function Streets({ layout, streets, loads, atmosphere }: Props) {
  const meshes = useMemo(() => {
    const { network } = streets;
    const roads = new Mesh<BufferGeometry, ShaderMaterial>(roadMesh(layout, streets, loads), new ShaderMaterial({
      vertexShader: shaders.roadVertex, fragmentShader: shaders.roadFragment, uniforms: { ...atmosphere },
      side: DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    }));
    roads.renderOrder = 0.5; // after the platforms they lie on

    const prop = (reach: number) => new ShaderMaterial({
      vertexShader: shaders.propVertex, fragmentShader: shaders.propFragment, uniforms: { ...atmosphere, uReach: { value: reach } },
    });
    const lamp = boxes('aGlow', [
      { size: [0.06, 1.75, 0.06], at: [0, 0, 0], value: [-1, -1, -1] },
      { size: [0.05, 0.05, 0.5], at: [0, 1.72, -0.22], value: [-1, -1, -1] },
      { size: [0.13, 0.05, 0.26], at: [0, 1.68, -0.4], value: [2.1, 1.45, 0.75] },
    ]);
    const standing = lamps(network);
    setInstances(lamp, standing, { iPosition: (l) => [l.x, l.y, l.z], iFacing: (l) => [l.towardX, l.towardZ], iLit: () => [1] });
    const pool = new InstancedBufferGeometry();
    const square = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    pool.index = square.index;
    pool.setAttribute('position', square.attributes.position!);
    setInstances(pool, standing, { iPosition: (l) => [l.x, l.y, l.z], iFacing: (l) => [l.towardX, l.towardZ] });
    const light = new Mesh(pool, new ShaderMaterial({
      vertexShader: shaders.poolVertex, fragmentShader: shaders.poolFragment, uniforms: { ...atmosphere },
      blending: AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -6,
    }));
    light.renderOrder = 0.6; // on top of the asphalt, below the cars
    const door = boxes('aGlow', [
      { size: [0.62, 0.98, 0.1], at: [0, 0, 0], value: [-1, -1, -1] },
      { size: [0.46, 0.86, 0.14], at: [0, 0, 0], value: [1.25, 0.82, 0.4] },
    ]);
    setInstances(door, network.doors, {
      iPosition: (d) => [d.x, d.y, d.z], iFacing: (d) => [d.outX, d.outZ], iLit: (_, i) => [layout.buildings[i]!.lit ? 1 : 0],
    });
    const all = [roads, light, new Mesh(lamp, prop(240)), new Mesh(door, prop(240))];
    for (const mesh of all) mesh.frustumCulled = false;
    return all;
  }, [layout, streets, loads, atmosphere]);
  useEffect(() => () => meshes.forEach((mesh) => { mesh.geometry.dispose(); mesh.material.dispose(); }), [meshes]);
  return meshes.map((mesh) => <primitive key={mesh.uuid} object={mesh} />);
}
