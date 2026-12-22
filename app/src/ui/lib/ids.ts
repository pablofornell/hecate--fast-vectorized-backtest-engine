/** Unique element ids, for example `field-3`. Port of `next_id` in `components/fields.rs`. */
let next = 0;

/** Returns a new id for an element. */
export function nextId(prefix: string): string {
  next += 1;
  return `${prefix}-${next}`;
}
