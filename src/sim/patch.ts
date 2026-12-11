/**
 * JSON PATCHES
 * ------------
 * Compact structural differences between two JSON-compatible values, used to
 * store a lineage record's genome as a change from its parent's genome. A
 * child usually differs from its parent in about 5% of its values, so a long
 * run's ancestry shrinks several-fold. Applying a patch reproduces the target
 * exactly (numbers are copied, never recomputed).
 *
 * A patch is a list of operations, each keyed by a dot-separated path:
 *   [path, value]      set
 *   [path]             delete an object key
 *   [path, n, 1]       set an array's length (emitted before its element sets)
 */
export type PatchOp = [string] | [string, unknown] | [string, number, 1];

type J = unknown;

const isObj = (x: J): x is Record<string, J> => x !== null && typeof x === 'object' && !Array.isArray(x);

function walk(a: J, b: J, path: string, out: PatchOp[]) {
  if (a === b) return;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) out.push([path, b.length, 1]);
    for (let i = 0; i < b.length; i++) walk(i < a.length ? a[i] : undefined, b[i], path ? `${path}.${i}` : `${i}`, out);
    return;
  }
  if (isObj(a) && isObj(b)) {
    for (const k of Object.keys(b)) {
      if (k.includes('.')) throw new Error('patch: key contains "."');
      if (b[k] === undefined) continue;
      walk(a[k], b[k], path ? `${path}.${k}` : k, out);
    }
    for (const k of Object.keys(a)) if (a[k] !== undefined && b[k] === undefined) out.push([path ? `${path}.${k}` : k]);
    return;
  }
  if (b === undefined) return;
  // value replaced wholesale (primitive change, or a type change)
  out.push([path, b]);
}

/** Operations that turn `a` into `b`. Both must be plain JSON values (no undefined inside arrays, no NaN). */
export function diffJSON(a: J, b: J): PatchOp[] {
  const out: PatchOp[] = [];
  if (!isObj(a) || !isObj(b)) throw new Error('patch: roots must be objects');
  walk(a, b, '', out);
  return out;
}

/** Applies `ops` to a deep copy of `base` and returns the result. `base` is not modified. */
export function applyPatch<T>(base: T, ops: PatchOp[]): T {
  const root = JSON.parse(JSON.stringify(base)) as Record<string, J>;
  for (const op of ops) {
    const keys = op[0].split('.');
    let cur: Record<string, J> | J[] = root;
    for (let i = 0; i < keys.length - 1; i++) cur = (cur as Record<string, J>)[keys[i]] as Record<string, J>;
    const last = keys[keys.length - 1];
    if (op.length === 1) delete (cur as Record<string, J>)[last];
    else if (op.length === 3) ((cur as Record<string, J>)[last] as J[]).length = op[1];
    else (cur as Record<string, J>)[last] = JSON.parse(JSON.stringify(op[1]));
  }
  return root as T;
}
