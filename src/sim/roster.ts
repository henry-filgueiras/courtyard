import type { BuildKind, EnemyKind } from './config';

/**
 * Who is who. Ids come from one counter that projectiles also use, so an extra shot renumbers every later enemy.
 * Runs are therefore matched by role: the machine's place in the layout or order list, the enemy's place in the march.
 */
export class Roster {
  private readonly keys = new Map<number, string>();
  private readonly ids = new Map<string, number>();
  readonly kinds = new Map<string, BuildKind | EnemyKind>();
  add(key: string, id: number, kind: BuildKind | EnemyKind): void {
    this.keys.set(id, key);
    this.ids.set(key, id);
    this.kinds.set(key, kind);
  }
  key(id: number): string;
  key(id: number | null): string | null;
  key(id: number | null): string | null {
    return id === null ? null : this.keys.get(id) ?? `unknown-${id}`;
  }
  id(key: string | null): number | null {
    return key === null ? null : this.ids.get(key) ?? null;
  }
  all(): string[] {
    return [...this.ids.keys()];
  }
}

export const KIND_NAMES: Record<BuildKind | EnemyKind, string> = { rattler: 'Rattler', lance: 'Lance', barricade: 'Barricade', well: 'Drag Well', carrier: 'carrier', runner: 'runner' };

/** "Lance 3", "Rattler placed by order 1", "carrier no. 7". */
export function nameOf(roster: Roster, key: string | null): string {
  if (key === null) return 'nothing';
  const [role, n] = key.split('-') as [string, string];
  const kind = KIND_NAMES[roster.kinds.get(key)!] ?? 'something';
  return role === 'start' ? `${kind} ${n}` : role === 'order' ? `${kind} placed by order ${n}` : `${kind} no. ${n}`;
}
