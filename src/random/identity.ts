/**
 * Stable random identities. A draw is a pure function of *what it is for*, not of
 * how many draws happened before it, so adding a cosmetic draw can never reshuffle combat.
 */
export function uniform(...identity: (string | number)[]): number {
  const key = identity.join('|');
  let a = 0xdeadbeef ^ key.length;
  let b = 0x41c6ce57 ^ key.length;
  for (let i = 0; i < key.length; i++) {
    const ch = key.charCodeAt(i);
    a = Math.imul(a ^ ch, 2654435761);
    b = Math.imul(b ^ ch, 1597334677);
  }
  a = mix(a ^ (b >>> 15));
  b = mix(b ^ (a >>> 13));
  // 53 bits, centred in its bucket so the result is strictly inside (0, 1).
  return ((a >>> 5) * 67108864 + (b >>> 6) + 0.5) / 9007199254740992;
}

function mix(h: number): number {
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return h ^ (h >>> 16);
}

/** Short stable fingerprint for configurations and world states. */
export function digest(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x1b873593;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    a = Math.imul(a ^ ch, 16777619);
    b = Math.imul(b ^ ch, 2246822519);
  }
  return ((mix(a) >>> 0).toString(16).padStart(8, '0') + (mix(b) >>> 0).toString(16).padStart(8, '0')).slice(0, 12);
}
