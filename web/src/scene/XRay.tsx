import type { ShapeId } from '@codeverse/shared';
import { useThree } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import { Color, Mesh, ShaderMaterial, Vector3, type WebGLRenderer } from 'three';
import type { Floor } from '../city/floors.ts';
import type { Building } from '../city/layout.ts';
import { prefersLessMotion } from '../state/motion.ts';
import type { Atmosphere } from './atmosphere.ts';
import { floorGeometry, type Piece } from './floorPieces.ts';
import { useFrame } from './frame.ts';
import { floorFragment, floorVertex, glassFragment, glassVertex } from './shaders.ts';
import { buildingShape } from './shapes.ts';

interface Props {
  building: Building; shape: ShapeId; color: string;
  floors: readonly Floor[]; pieces: readonly Piece[];
  atmosphere: Atmosphere;
  /** Shared uniform with the floor under the pointer. */
  hoveredFloor: { value: number };
  /** Clicked floor, or -1. */
  marked: number;
}

/** The selected building: glass walls with its functions inside. The only building that is not instanced. */
export function XRay({ building, shape, color, floors, pieces, atmosphere, hoveredFloor, marked }: Props) {
  const { meshes, reveal, markedFloor } = useMemo(() => {
    const reveal = { value: prefersLessMotion() ? 1 : 0 };
    const markedFloor = { value: -1 };
    const shared = { ...atmosphere, uPosition: { value: new Vector3(building.x, building.y, building.z) }, uColor: { value: new Color(color) } };
    const inside = new Mesh(floorGeometry(building, floors, pieces), new ShaderMaterial({
      vertexShader: floorVertex, fragmentShader: floorFragment,
      uniforms: { ...shared, uReveal: reveal, uHoverFloor: hoveredFloor, uMarkedFloor: markedFloor },
    }));
    const glass = new Mesh(buildingShape(shape), new ShaderMaterial({
      vertexShader: glassVertex, fragmentShader: glassFragment, transparent: true, depthWrite: false,
      uniforms: { ...shared, uSize: { value: new Vector3(building.width, building.height, building.depth) } },
    }));
    glass.geometry.instanceCount = 1;
    glass.renderOrder = 2;
    const meshes = [inside, glass];
    for (const mesh of meshes) mesh.frustumCulled = false;
    return { meshes, reveal, markedFloor };
  }, [building, shape, color, floors, pieces, atmosphere, hoveredFloor]);
  useEffect(() => { markedFloor.value = marked; }, [markedFloor, marked]);
  useEffect(() => () => meshes.forEach((mesh) => { mesh.geometry.dispose(); mesh.material.dispose(); }), [meshes]);
  const gl = useThree((state) => state.gl);
  useFrame((_, delta) => {
    reveal.value = Math.min(1, reveal.value + Math.min(delta, 0.05) * 1.1);
    // Three.js only logs a shader that does not compile, and the building would be gone.
    for (const { material } of meshes) if (refused(gl, material)) throw new Error('The graphics driver refused a shader of the x-ray.');
  });
  return meshes.map((mesh) => <primitive key={mesh.uuid} object={mesh} />);
}

function refused(gl: WebGLRenderer, material: ShaderMaterial): boolean {
  const { currentProgram } = gl.properties.get(material) as { currentProgram?: { diagnostics?: { runnable: boolean } } };
  return currentProgram?.diagnostics?.runnable === false && !gl.getContext().isContextLost();
}
