import { useThree } from '@react-three/fiber';
import { type RefObject, useEffect, useMemo } from 'react';
import { Vector3 } from 'three';
import { fitName, NAME_HEIGHT } from '../city/floorNames.ts';
import type { Floor } from '../city/floors.ts';
import type { Building } from '../city/layout.ts';
import { pick } from '../city/pick.ts';
import { INSET, type Piece } from './floorPieces.ts';
import { useFrame } from './frame.ts';

interface Props {
  building: Building; floors: readonly Floor[]; pieces: readonly Piece[];
  /** All buildings, to leave out names that one of them hides. */
  buildings: readonly Building[];
  /** Gets the names, and is kept as large as the building on screen so that district names stay clear of it. */
  container: RefObject<HTMLDivElement | null>;
}

/** Writes the name of each function on its floor, as long as there is room. HTML, so the text stays sharp. */
export function FloorNames({ building, floors, pieces, buildings, container }: Props) {
  const camera = useThree((state) => state.camera);
  const size = useThree((state) => state.size);
  const signs = useMemo(() => {
    const context = document.createElement('canvas').getContext('2d')!;
    context.font = '600 11.5px system-ui, sans-serif';
    const widths = new Map<string, number>();
    const measure = (text: string) => {
      let width = widths.get(text);
      if (width === undefined) widths.set(text, width = context.measureText(text).width);
      return width;
    };
    const index = buildings.indexOf(building);
    const signs = floors.map((floor, i) => {
      // A floor that spans a ledge is written on its taller part.
      const piece = pieces.filter((p) => p.floor === i).sort((a, b) => (b.to - b.from) - (a.to - a.from))[0]!;
      return { floor, piece, element: null as HTMLSpanElement | null, hidden: false };
    });
    return { index, signs, measure, frame: 0 };
  }, [building, floors, pieces, buildings]);
  useEffect(() => () => {
    signs.signs.forEach((sign) => { sign.element?.remove(); sign.element = null; });
    if (container.current) container.current.style.width = container.current.style.height = '0';
  }, [signs, container]);

  const v = useMemo(() => new Vector3(), []);
  useFrame(() => {
    const parent = container.current;
    if (!parent) return;
    const project = (x: number, y: number, z: number) => {
      v.set(x, y, z).project(camera);
      return v.z > 1 ? null : { x: (v.x + 1) * size.width / 2, y: (1 - v.y) * size.height / 2 };
    };
    const { x, z } = building;
    const away = Math.hypot(camera.position.x - x, camera.position.z - z) || 1;
    const [dx, dz] = [(camera.position.x - x) / away, (camera.position.z - z) / away];
    const box = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    for (const sx of [-0.5, 0.5]) for (const sz of [-0.5, 0.5]) for (const up of [0, 1]) {
      const p = project(x + sx * building.width, building.y + up * building.height, z + sz * building.depth);
      if (!p) continue;
      box.left = Math.min(box.left, p.x); box.right = Math.max(box.right, p.x);
      box.top = Math.min(box.top, p.y); box.bottom = Math.max(box.bottom, p.y);
    }
    const seen = box.right > box.left;
    Object.assign(parent.style, seen
      ? { transform: `translate(${box.left}px, ${box.top}px)`, width: `${box.right - box.left}px`, height: `${box.bottom - box.top}px` }
      : { width: '0', height: '0' });

    const turn = signs.frame++;
    signs.signs.forEach((sign, i) => {
      const { tier, from, to } = sign.piece;
      const [halfX, halfZ] = [(building.width * tier.size * INSET) / 2, (building.depth * tier.size * INSET) / 2];
      // Where the line from the middle of the floor to the camera leaves it.
      const out = Math.min(halfX / Math.max(Math.abs(dx), 1e-3), halfZ / Math.max(Math.abs(dz), 1e-3));
      const [px, pz, py] = [x + dx * out, z + dz * out, building.y + ((from + to) / 2) * building.height];
      const half = ((to - from) * building.height) / 2;
      const [low, high, at] = [project(px, py - half, pz), project(px, py + half, pz), project(px, py, pz)];
      // Half of what the floor covers from left to right, seen from here.
      const wide = (halfX * Math.abs(dz) + halfZ * Math.abs(dx)) * 0.95;
      const [left, right] = [project(px - dz * wide, py, pz + dx * wide), project(px + dz * wide, py, pz - dx * wide)];
      if (turn % 8 === i % 8) {
        const o = camera.position;
        sign.hidden = pick(buildings, o, { x: px - o.x, y: py - o.y, z: pz - o.z }) !== signs.index;
      }
      const text = seen && !sign.hidden && low && high && at && left && right
        ? fitName(sign.floor.name, Math.abs(right.x - left.x) - 6, Math.abs(low.y - high.y) - 2, signs.measure) : null;
      if (text === null) {
        if (sign.element) sign.element.hidden = true;
        return;
      }
      if (!sign.element) {
        sign.element = document.createElement('span');
        sign.element.className = sign.floor.kind;
        parent.append(sign.element);
      }
      sign.element.hidden = false;
      if (sign.element.textContent !== text) sign.element.textContent = text;
      sign.element.style.transform = `translate(${(at!.x - box.left).toFixed(1)}px, ${(at!.y - box.top - NAME_HEIGHT / 2).toFixed(1)}px) translateX(-50%)`;
    });
  });
  return null;
}
