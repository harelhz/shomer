/** Written by scripts/build.ts for each filter list. */
declare module 'filter-data' {
  import type { PackedScriptlets } from '../shared/filters/scriptlet-pack';

  /** The list's table. A function, so that it's only parsed when needed. */
  export function filterData(): PackedScriptlets;
  /** Its hostname keys (see `joinKeys`), or '' when registration already filtered by host. */
  export const filterKeys: string;
}
