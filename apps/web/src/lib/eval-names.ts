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

// The number for a kind's next document, one past the highest any file of
// that kind has, such as 11 after invoice-8.html and invoice-10.html: a
// count of the kept files would give a number a kept file has.
export function nextNumber(kind: string, files: Iterable<string>): number {
  let highest = 0;
  const pattern = new RegExp(`^${kind}-(\\d+)\\.`);
  for (const file of files) {
    const found = pattern.exec(file);
    if (found) highest = Math.max(highest, Number(found[1]));
  }
  return highest + 1;
}

// The team and priority of a generated triage message by its turn: with 5
// teams and 4 priorities, turn n takes team n mod 5 and priority n mod 4, so
// any 20 turns in a row give every pair once, and any 12 every team at
// least twice and every priority 3 times.
export function pairOf<Team, Priority>(
  turn: number,
  teams: readonly Team[],
  priorities: readonly Priority[],
): { team: Team; priority: Priority } {
  return {
    team: teams[turn % teams.length],
    priority: priorities[turn % priorities.length],
  };
}
