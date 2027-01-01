import { sha256 } from '@noble/hashes/sha256';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils';
import { Category } from '../api/types';
import { randomHex } from '../utils/text';
import { readJson, StorageKeys, writeJson } from './storage';

export type CatalogKind = 'live' | 'vod' | 'series';
export type PinAttempt = 'accepted' | 'rejected' | 'lockedOut';

export const MIN_PIN = 4;
export const MAX_PIN = 8;

const FREE_ATTEMPTS = 5;
const FIRST_LOCKOUT_MS = 60_000;
const MAX_LOCKOUT_MS = 15 * 60_000;
export const IDLE_RELOCK_MS = 30 * 60_000;

// "18+", "+18", or a whole word like "XXX", "Adults", "Porn", "Erotik".
// The same rule as the Flutter app.
const ADULT_NAME = /18\s*\+|\+\s*18|(^|[^a-z0-9])(xxx|adults?|porn\w*|erotic\w*|erotik\w*)(?![a-z0-9])/i;

interface Saved {
  enabled?: boolean;
  lockAdult?: boolean;
  salt?: string;
  hash?: string;
  failed?: number;
  lockedOutUntil?: number;
  // playlist id -> kind -> category ids
  locked?: Record<string, Partial<Record<CatalogKind, string[]>>>;
}

interface Categorized {
  category_id?: string;
  category_ids?: Array<string | number>;
}

export function looksLikeAdultCategory(name: string): boolean {
  return ADULT_NAME.test(name);
}

export function isValidPin(pin: string): boolean {
  return pin.length >= MIN_PIN && pin.length <= MAX_PIN && /^\d+$/.test(pin);
}

// A PIN that hides chosen categories, and by default every category named like
// adult content, until it is entered again. Unlocking lasts until the app
// leaves the foreground or nobody has used it for half an hour.
export class ParentalControls {
  private saved: Saved = {};
  private unlocked = false;
  private lastActivity = 0;
  private watching = false;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  // Changes with every change, for useSyncExternalStore.
  private version = 0;

  async load(): Promise<void> {
    const raw = await readJson<Saved>(StorageKeys.parentalControls);
    this.saved = raw && typeof raw === 'object' ? raw : {};
    this.changed();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  get hasPin(): boolean {
    return !!this.saved.hash && !!this.saved.salt;
  }

  get enabled(): boolean {
    return this.saved.enabled === true && this.hasPin;
  }

  get locksAdultCategories(): boolean {
    return this.saved.lockAdult !== false;
  }

  get isLocked(): boolean {
    return this.enabled && !this.unlocked;
  }

  get isUnlocked(): boolean {
    return this.unlocked;
  }

  isManuallyLocked(playlist: string, kind: CatalogKind, categoryId: string): boolean {
    return this.saved.locked?.[playlist]?.[kind]?.includes(categoryId) ?? false;
  }

  lockedCategoryIds(playlist: string, kind: CatalogKind, categories: Category[]): Set<string> {
    const ids = new Set<string>();
    for (const category of categories) {
      const id = String(category.category_id);
      const adult = this.locksAdultCategories && looksLikeAdultCategory(category.category_name);
      if (adult || this.isManuallyLocked(playlist, kind, id)) ids.add(id);
    }
    return ids;
  }

  setPin(pin: string): void {
    if (!isValidPin(pin)) throw new Error('Invalid PIN');
    // The salt only has to differ between devices; it isn't a secret.
    const salt = randomHex(32);
    this.save({ salt, hash: hashPin(pin, salt), failed: undefined, lockedOutUntil: undefined });
  }

  lockoutRemaining(now = Date.now()): number {
    return Math.max(0, (this.saved.lockedOutUntil ?? 0) - now);
  }

  // Wrong PINs are counted across restarts, so closing the app doesn't help
  // someone guessing.
  attemptPin(pin: string, now = Date.now()): PinAttempt {
    if (this.lockoutRemaining(now) > 0) return 'lockedOut';
    if (this.hasPin && hashPin(pin, this.saved.salt as string) === this.saved.hash) {
      if (this.saved.failed) this.save({ failed: undefined, lockedOutUntil: undefined });
      return 'accepted';
    }
    const failed = (this.saved.failed ?? 0) + 1;
    const over = failed - FREE_ATTEMPTS;
    if (over < 0) {
      this.save({ failed });
      return 'rejected';
    }
    const wait = Math.min(FIRST_LOCKOUT_MS * 2 ** Math.min(over, 10), MAX_LOCKOUT_MS);
    this.save({ failed, lockedOutUntil: now + wait });
    return 'lockedOut';
  }

  unlock(): void {
    if (!this.enabled || this.unlocked) return;
    this.unlocked = true;
    this.lastActivity = Date.now();
    this.scheduleRelock(IDLE_RELOCK_MS);
    this.changed();
  }

  lock(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (!this.unlocked) return;
    this.unlocked = false;
    this.changed();
  }

  noteActivity(): void {
    this.lastActivity = Date.now();
  }

  // Time spent watching doesn't count as idle, so nothing disappears in the
  // middle of a film.
  setWatching(watching: boolean): void {
    this.watching = watching;
    if (!watching) this.noteActivity();
  }

  setEnabled(enabled: boolean): void {
    if (enabled && !this.hasPin) throw new Error('Set a PIN first');
    this.save({ enabled });
    if (!enabled) this.lock();
  }

  setLocksAdultCategories(lockAdult: boolean): void {
    this.save({ lockAdult });
  }

  setCategoryLocked(playlist: string, kind: CatalogKind, categoryId: string, locked: boolean): void {
    const kinds = this.saved.locked?.[playlist] ?? {};
    const ids = new Set(kinds[kind] ?? []);
    if (locked) ids.add(categoryId);
    else ids.delete(categoryId);
    this.save({ locked: { ...this.saved.locked, [playlist]: { ...kinds, [kind]: [...ids] } } });
  }

  forgetPlaylist(playlist: string): void {
    if (!this.saved.locked?.[playlist]) return;
    const { [playlist]: _, ...locked } = this.saved.locked;
    this.save({ locked });
  }

  private scheduleRelock(delay: number): void {
    this.idleTimer = setTimeout(() => {
      const idle = this.watching ? 0 : Date.now() - this.lastActivity;
      if (idle >= IDLE_RELOCK_MS) this.lock();
      else this.scheduleRelock(IDLE_RELOCK_MS - idle);
    }, delay);
  }

  private save(change: Partial<Saved>): void {
    this.saved = { ...this.saved, ...change };
    writeJson(StorageKeys.parentalControls, this.saved);
    this.changed();
  }

  private changed(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}

function hashPin(pin: string, salt: string): string {
  return bytesToHex(sha256(utf8ToBytes(`${salt}:${pin}`)));
}

// An item is hidden when any of its categories is, not only its main one.
export function inCategories(item: Categorized, ids: Set<string>): boolean {
  if (ids.size === 0) return false;
  if (item.category_id !== undefined && ids.has(String(item.category_id))) return true;
  return Array.isArray(item.category_ids) && item.category_ids.some((id) => ids.has(String(id)));
}

export const parentalControls = new ParentalControls();
