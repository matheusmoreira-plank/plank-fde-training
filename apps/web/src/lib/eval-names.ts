// Names for new eval cases that no case in the set already has, so a
// reviewed candidate can always be appended: a set refuses a repeated id.

// The base when it's free, else the base with the first free number from 2,
// such as faq-refunds-2. The id it gives is reserved in taken.
export function freeId(base: string, taken: Set<string>): string {
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = `${base}-${n}`;
  taken.add(id);
  return id;
}
