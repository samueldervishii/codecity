import { type CityGraph, type FileNode, type FolderNode, ROOT_ID } from '@codeverse/shared';
import { type Rect, inset, squarify } from './treemap.ts';

/** All lengths are in world units. x and z lie on the ground, y points up. */
export const STREET = 3.2; // between buildings
export const AVENUE = 8.4; // between districts
export const DISTRICT_PADDING = 2.4; // from the edge of a platform to its outermost street
export const PLATFORM_STEP = 1.1; // height added by each folder level
export const MIN_SIDE = 3.6;
export const MIN_HEIGHT = 2.5;
const MAX_ASPECT = 1.6;

export interface Building {
  id: string;
  name: string;
  language: string;
  /** Center of the base. */
  x: number; y: number; z: number;
  width: number; depth: number; height: number;
  /** Hash of the path, 32 bits. Decides which windows are lit. */
  seed: number;
  /** false for files that could not be measured. */
  lit: boolean;
  /** Partly parsed. */
  warning: boolean;
  loc: number | null;
  complexity: number | null;
  /** Its piece of land, up to the middle of the streets around it. */
  lot: Rect;
  /** Index of its district. */
  district: number;
}

export interface District {
  id: string;
  /** Folder name. A chain of folders that hold only each other is one district: "src/main/java". */
  name: string;
  /** 1 for the city itself. */
  level: number;
  /** Center, and height of the platform's surface. */
  x: number; y: number; z: number;
  width: number; depth: number;
  /** Its piece of land in the surrounding district, up to the middle of the streets. null for the city itself. */
  lot: Rect | null;
  /** Index of the surrounding district, or -1. */
  parent: number;
}

export interface CityLayout {
  width: number;
  depth: number;
  /** Top of the tallest building. */
  height: number;
  districts: District[];
  buildings: Building[];
}

/** Base side for a file. Area grows with LOC, but slower and slower for huge files. */
export function sideFor(loc: number | null): number {
  const lines = loc ?? 0;
  return MIN_SIDE + 0.5 * Math.sqrt(Math.min(lines, 1500)) + 4 * Math.log(Math.max(lines, 1500) / 1500);
}

/** Square root, so tall files stand out without flattening the rest; logarithmic past 250. */
export function heightFor(complexity: number | null): number {
  const value = complexity ?? 0;
  const root = Math.sqrt(Math.min(value, 250)) * (1 + 0.45 * Math.log(Math.max(value, 250) / 250));
  return MIN_HEIGHT + 3.4 * root;
}

/** FNV-1a, 32 bits. */
export function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 0x01000193);
  return value >>> 0;
}

/** A piece of land for a file or a folder. `boost` enlarges it when its cell came out too thin. */
type Plot = { id: string; boost: number } & ({ file: FileNode; side: number } | { folder: Folder });
interface Folder { id: string; name: string; plots: Plot[] }

/** Treemap of the whole repo. The same graph always gives the same city. */
export function layoutCity(graph: Pick<CityGraph, 'nodes'>): CityLayout {
  const root = buildTree(graph.nodes);
  // A small file next to a huge one gets a sliver of land. Enlarge only such plots and try
  // again. Buildings never outgrow their LOC, so a larger plot just means a wider street.
  for (;;) {
    const side = Math.sqrt(contentArea(root)) + 2 * DISTRICT_PADDING;
    const layout = place(root, { x: -side / 2, z: -side / 2, width: side, depth: side });
    if (layout) return layout;
  }
}

/** Up to this many files, a district is only as large as they need. */
const SMALL = 2;
const isSmall = (folder: Folder): boolean => folder.plots.length <= SMALL && folder.plots.every((plot) => 'file' in plot);

const contentArea = (folder: Folder): number => folder.plots.reduce((sum, plot) => sum + plotArea(plot), 0);

const plotArea = (plot: Plot): number => plot.boost
  * ('file' in plot ? plot.side + STREET : Math.sqrt(contentArea(plot.folder)) + 2 * DISTRICT_PADDING + AVENUE) ** 2;

function buildTree(nodes: CityGraph['nodes']): Folder {
  const children = new Map<string, { folders: FolderNode[]; files: FileNode[] }>();
  const childrenOf = (id: string) => {
    let entry = children.get(id);
    if (!entry) children.set(id, entry = { folders: [], files: [] });
    return entry;
  };
  let rootName = '';
  for (const node of nodes) {
    if (node.kind === 'file') childrenOf(node.parent).files.push(node);
    else if (node.parent !== null) childrenOf(node.parent).folders.push(node);
    else rootName = node.name;
  }

  const build = (id: string, name: string): Folder => {
    let { folders, files } = childrenOf(id);
    while (id !== ROOT_ID && files.length === 0 && folders.length === 1) {
      const only = folders[0] as FolderNode;
      id = only.id;
      name = `${name}/${only.name}`;
      ({ folders, files } = childrenOf(id));
    }
    return {
      id, name,
      plots: [
        ...files.map((file) => ({ id: file.id, boost: 1, file, side: sideFor(file.metrics.loc) })),
        ...folders.map((child) => {
          const folder = build(child.id, child.name);
          return { id: folder.id, boost: 1, folder };
        }),
        // Adding areas in another order would change the last digits of the result.
      ].sort((a, b) => (a.id < b.id ? -1 : 1)),
    };
  };
  return build(ROOT_ID, rootName);
}

/** Returns null, after enlarging the plots at fault, if some building does not get its footprint. */
function place(root: Folder, ground: Rect): CityLayout | null {
  const buildings: Building[] = [];
  const districts: District[] = [];
  let fits = true;
  const enlarge = (plot: Plot) => {
    plot.boost *= 1.15;
    fits = false;
  };

  const visit = (folder: Folder, rect: Rect, level: number, lot: Rect | null, parent: number): void => {
    const y = level * PLATFORM_STEP;
    const index = districts.length;
    const firstBuilding = buildings.length;
    const district: District = { id: folder.id, name: folder.name, level, y, ...center(rect), width: rect.width, depth: rect.depth, lot, parent };
    districts.push(district);
    const plots = folder.plots.map((plot) => ({ plot, area: plotArea(plot) }))
      .sort((a, b) => b.area - a.area || (a.plot.id < b.plot.id ? -1 : 1));
    const cells = squarify(plots.map((p) => p.area), inset(rect, DISTRICT_PADDING));
    for (const [i, { plot }] of plots.entries()) {
      const cell = cells[i] as Rect;
      if ('folder' in plot) {
        const plaza = inset(cell, AVENUE / 2);
        const inner = Math.min(plaza.width, plaza.depth) - 2 * DISTRICT_PADDING;
        if (inner >= MIN_SIDE + STREET) visit(plot.folder, plaza, level + 1, cell, index);
        else enlarge(plot);
        continue;
      }
      let { width, depth } = inset(cell, STREET / 2);
      width = Math.min(width, depth * MAX_ASPECT);
      depth = Math.min(depth, width * MAX_ASPECT);
      const area = plot.side ** 2;
      if (!(Math.min(width, depth) > 0 && width * depth >= area * 0.9)) {
        enlarge(plot);
        continue;
      }
      // Use only what the LOC call for, so equal files look equal everywhere.
      const shrink = Math.min(1, Math.sqrt(area / (width * depth)));
      width *= shrink;
      depth *= shrink;
      const { file } = plot;
      buildings.push({
        id: file.id, name: file.name, language: file.language,
        y, ...center(cell), width, depth, height: heightFor(file.metrics.complexity),
        seed: hash(file.id), lit: file.metrics.complexity !== null,
        warning: file.warning !== null && file.metrics.complexity !== null,
        loc: file.metrics.loc, complexity: file.metrics.complexity, lot: cell, district: index,
      });
    }
    if (lot && isSmall(folder)) shrinkToFit(district, buildings.slice(firstBuilding));
  };

  visit(root, ground, 1, null, -1);
  if (!fits) return null;
  return {
    width: ground.width, depth: ground.depth, districts, buildings,
    height: buildings.reduce((top, b) => Math.max(top, b.y + b.height), PLATFORM_STEP),
  };
}

/** Moves the one or two buildings of a district together and cuts its platform to their size. */
function shrinkToFit(district: District, buildings: Building[]): void {
  const [first, second] = buildings;
  if (!first) return;
  const alongX = second !== undefined && Math.abs(first.x - second.x) > Math.abs(first.z - second.z);
  const ordered = [...buildings].sort((a, b) => (alongX ? a.x - b.x : a.z - b.z));
  const total = (size: 'width' | 'depth') => ordered.reduce((sum, b) => sum + b[size] + STREET, 0);
  const widest = (size: 'width' | 'depth') => Math.max(...ordered.map((b) => b[size])) + STREET;
  const [width, depth] = alongX ? [total('width'), widest('depth')] : [widest('width'), total('depth')];
  let [x, z] = [district.x - width / 2, district.z - depth / 2];
  for (const b of ordered) {
    b.lot = alongX ? { x, z, width: b.width + STREET, depth } : { x, z, width, depth: b.depth + STREET };
    Object.assign(b, center(b.lot));
    if (alongX) x += b.lot.width;
    else z += b.lot.depth;
  }
  district.width = width + 2 * DISTRICT_PADDING;
  district.depth = depth + 2 * DISTRICT_PADDING;
}

const center = (rect: Rect) => ({ x: rect.x + rect.width / 2, z: rect.z + rect.depth / 2 });
