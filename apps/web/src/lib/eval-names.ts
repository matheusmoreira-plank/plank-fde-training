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

function gcd(a: number, b: number): number {
  return b === 0 ? a : gcd(b, a % b);
}

// The team and priority of a generated triage message by its turn, for any
// number of each: turn n takes team n mod T and priority (n + k) mod P,
// where k counts the whole runs of lcm(T, P) turns before n, modulo
// gcd(T, P). Each run gives lcm(T, P) different pairs, and k moves the next
// run onto the pairs it hasn't given, so any T · P turns in a row give every
// pair once. With 5 teams and 4 priorities, k is always 0: turn n takes
// priority n mod 4, and any 12 turns give every team at least twice and
// every priority 3 times.
export function pairOf<Team, Priority>(
  turn: number,
  teams: readonly Team[],
  priorities: readonly Priority[],
): { team: Team; priority: Priority } {
  const common = gcd(teams.length, priorities.length);
  const run = (teams.length * priorities.length) / common;
  const shift = Math.floor(turn / run) % common;
  return {
    team: teams[turn % teams.length],
    priority: priorities[(turn + shift) % priorities.length],
  };
}
