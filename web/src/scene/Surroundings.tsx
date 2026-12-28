import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import {
  BoxGeometry, CylinderGeometry, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, SphereGeometry, BackSide, type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type CityLayout, PLATFORM_STEP } from '../city/layout.ts';
import type { Atmosphere } from './atmosphere.ts';
import { setInstances } from './instances.ts';
import * as shaders from './shaders.ts';
import { HORIZON, ZENITH } from './theme.ts';

interface Props {
  layout: CityLayout;
  atmosphere: Atmosphere;
  /** Dims everything but the selected building and its routes. */
  dimmed: boolean;
  /** Lets time pass. Off for people who prefer less motion. */
  moving: boolean;
}

/** Sky, ground, district platforms and warning lights. */
export function Surroundings({ layout, atmosphere, dimmed, moving }: Props) {
  const meshes = useMemo(() => {
    const sky = new Mesh(new SphereGeometry(1, 32, 16), new ShaderMaterial({
      vertexShader: shaders.skyVertex, fragmentShader: shaders.skyFragment, side: BackSide, depthWrite: false,
      uniforms: { uHorizon: { value: HORIZON }, uZenith: { value: ZENITH } },
    }));
    sky.renderOrder = 1; // after the city, so hidden sky costs nothing

    const ground = new Mesh(new PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new ShaderMaterial({
      vertexShader: shaders.groundVertex, fragmentShader: shaders.groundFragment, uniforms: { ...atmosphere, uCity: { value: layout.width } },
    }));
    ground.scale.setScalar(layout.width * 40);

    const slab = instanced(new BoxGeometry(1, 1, 1).translate(0, -0.5, 0));
    setInstances(slab, layout.districts, {
      iPosition: (d) => [d.x, d.y, d.z],
      iSize: (d) => [d.width, PLATFORM_STEP, d.depth],
      iLevel: (d) => [d.level],
    });
    const platforms = new Mesh(slab, new ShaderMaterial({
      vertexShader: shaders.platformVertex, fragmentShader: shaders.platformFragment, uniforms: { ...atmosphere },
    }));

    const warnings = layout.buildings.filter((b) => b.warning);
    const beacon = instanced(mergeGeometries([
      new CylinderGeometry(0.09, 0.09, 1.2, 6).translate(0, 0.6, 0), new SphereGeometry(0.42, 12, 8).translate(0, 1.65, 0),
    ]));
    setInstances(beacon, warnings, { iPosition: (b) => [b.x, b.y + b.height, b.z], iPhase: (b) => [(b.seed % 628) / 100] });
    const beacons = new Mesh(beacon, new ShaderMaterial({
      vertexShader: shaders.beaconVertex, fragmentShader: shaders.beaconFragment, uniforms: { ...atmosphere },
    }));

    const meshes = [sky, ground, platforms, ...(warnings.length ? [beacons] : [])];
    for (const mesh of meshes) mesh.frustumCulled = false;
    return meshes;
  }, [layout, atmosphere]);

  useEffect(() => () => meshes.forEach((mesh) => { mesh.geometry.dispose(); mesh.material.dispose(); }), [meshes]);
  useFrame((_, frameTime) => {
    const delta = Math.min(frameTime, 0.05);
    if (moving) atmosphere.uTime.value += delta;
    atmosphere.uDim.value += ((dimmed ? 0.085 : 1) - atmosphere.uDim.value) * Math.min(1, delta * 9);
  });
  return meshes.map((mesh) => <primitive key={mesh.uuid} object={mesh} />);
}

function instanced(base: BufferGeometry): InstancedBufferGeometry {
  const geometry = new InstancedBufferGeometry();
  geometry.index = base.index;
  for (const [name, attribute] of Object.entries(base.attributes)) geometry.setAttribute(name, attribute);
  return geometry;
}
