import { useFrame, useThree } from '@react-three/fiber';
import { type RefObject, useEffect, useMemo, useRef } from 'react';
import { Raycaster, Vector2 } from 'three';
import type { Building, CityLayout } from '../city/layout.ts';
import { pick } from '../city/pick.ts';

interface Props {
  layout: CityLayout;
  hovered: { value: number };
  tooltip: RefObject<HTMLDivElement | null>;
  onHover: (building: Building | null) => void;
  /** Called with the index of the clicked building, or -1 for a click next to one. */
  onSelect: (index: number) => void;
}

/** Handles clicks, finds the building under the pointer, at most once per frame, and keeps the tooltip next to it. */
export function Hover({ layout, hovered, tooltip, onHover, onSelect }: Props) {
  const canvas = useThree((state) => state.gl.domElement);
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const raycaster = useMemo(() => new Raycaster(), []);
  const buildingAt = (x: number, y: number): number => {
    raycaster.setFromCamera(new Vector2((x / size.width) * 2 - 1, 1 - (y / size.height) * 2), camera);
    return pick(layout.buildings, raycaster.ray.origin, raycaster.ray.direction);
  };
  const find = useRef(buildingAt);
  find.current = buildingAt;

  useEffect(() => {
    let start: { x: number; y: number } | null = null;
    const onDown = (event: PointerEvent) => { start = event.button === 0 && event.isPrimary ? { x: event.clientX, y: event.clientY } : null; };
    const onUp = (event: PointerEvent) => {
      // A click is a press without a drag.
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) < 5) onSelect(find.current(event.offsetX, event.offsetY));
      start = null;
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onSelect(-1); };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);
    window.addEventListener('keydown', onKey);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      window.removeEventListener('keydown', onKey);
    };
  }, [canvas, onSelect]);

  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      // While dragging the camera, whatever passes under the pointer is not of interest.
      pointer.current = event.buttons === 0 ? { x: event.offsetX, y: event.offsetY } : null;
    };
    const onLeave = () => { pointer.current = null; };
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerdown', onLeave);
    canvas.addEventListener('pointerleave', onLeave);
    return () => {
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerdown', onLeave);
      canvas.removeEventListener('pointerleave', onLeave);
      hovered.value = -1;
      onHover(null);
    };
  }, [canvas, layout, hovered, onHover]);

  useFrame(() => {
    const at = pointer.current;
    let index = -1;
    if (at) {
      index = buildingAt(at.x, at.y);
      const box = tooltip.current;
      if (box) {
        const x = Math.min(at.x + 16, size.width - box.offsetWidth - 8);
        const y = at.y + 20 + box.offsetHeight > size.height ? at.y - box.offsetHeight - 12 : at.y + 20;
        box.style.transform = `translate(${x}px, ${y}px)`;
      }
    }
    if (index === hovered.value) return;
    hovered.value = index;
    canvas.style.cursor = index === -1 ? '' : 'pointer';
    onHover(layout.buildings[index] ?? null);
  });
  return null;
}
