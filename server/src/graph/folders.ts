import path from 'node:path/posix';
import { type FileNode, type FolderNode, ROOT_ID } from '@codeverse/shared';
import { compare } from './scan.ts';

/** Folder nodes for every folder that holds a building, directly or deeper. */
export function foldersFor(files: FileNode[], rootName: string): FolderNode[] {
  const ids = new Set<string>([ROOT_ID]);
  for (const file of files) {
    for (let folder = file.parent; !ids.has(folder); folder = path.dirname(folder)) ids.add(folder);
  }
  return [...ids].sort(compare).map((id) => ({
    kind: 'folder', id,
    name: id === ROOT_ID ? rootName : path.basename(id),
    parent: id === ROOT_ID ? null : path.dirname(id),
  }));
}
