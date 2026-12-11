// Scene edits replace contour arrays. Cache by that immutable input and by
// the dimensions or cut geometry that can alter the result.
export function geometryCache<T>() {
  const entries = new WeakMap<object, {key: readonly unknown[]; value: T}[]>();
  return (input: object, key: readonly unknown[], compute: () => T): T => {
    const previous = entries.get(input) ?? [];
    const found = previous.findIndex(entry =>
      entry.key.length === key.length && entry.key.every((value, i) => value === key[i]));
    const entry = found < 0 ? {key, value: compute()} : previous.splice(found, 1)[0];
    previous.unshift(entry);
    if (previous.length > 4) previous.pop();
    entries.set(input, previous);
    return entry.value;
  };
}
