import type { LibraryStore } from './ports.js';
import type { DuplicateGroup, LibraryFile } from './types.js';

export function groupDuplicates(files: LibraryFile[]): DuplicateGroup[] {
  const byMd5 = new Map<string, LibraryFile[]>();
  for (const file of files) {
    if (file.deletedAt !== undefined && file.deletedAt !== null) continue;
    if (!file.md5) continue;
    const list = byMd5.get(file.md5) ?? [];
    list.push(file);
    byMd5.set(file.md5, list);
  }
  const groups: DuplicateGroup[] = [];
  for (const [md5, list] of byMd5.entries()) {
    if (list.length < 2) continue;
    const size = list[0]!.size;
    const total = list.reduce((sum, f) => sum + f.size, 0);
    const wasted = total - size;
    groups.push({
      md5,
      files: [...list].sort((a, b) => a.path.localeCompare(b.path)),
      size,
      count: list.length,
      wastedBytes: wasted,
    });
  }
  groups.sort((a, b) => b.wastedBytes - a.wastedBytes || a.md5.localeCompare(b.md5));
  return groups;
}

export async function findDuplicates(store: LibraryStore): Promise<DuplicateGroup[]> {
  if (store.listDuplicates) {
    const groups = await store.listDuplicates();
    return groups.map((g) => ({
      ...g,
      count: g.files.length,
      wastedBytes: g.files.reduce((sum, f) => sum + f.size, 0) - g.size,
    }));
  }
  const files = store.listAll ? await store.listAll() : [];
  return groupDuplicates(files);
}

export function totalWastedBytes(groups: DuplicateGroup[]): number {
  return groups.reduce((sum, g) => sum + g.wastedBytes, 0);
}
