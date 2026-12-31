import { DOCUMENT, DestroyRef, Injectable, computed, inject, signal } from '@angular/core';

export type AppearancePreference = 'system' | 'light' | 'dark';
export type ResolvedAppearance = 'light' | 'dark';

const storageKey = 'ag-appearance';
const preferences: readonly AppearancePreference[] = ['system', 'light', 'dark'];

/** Light/dark preference for the Liquid Glass theme; "system" follows the OS setting. */
@Injectable({ providedIn: 'root' })
export class Appearance {
  private readonly document = inject(DOCUMENT);
  private readonly current = signal<AppearancePreference>(this.restore());
  private readonly systemDark = signal(false);

  readonly preference = this.current.asReadonly();
  /** The appearance actually on screen. */
  readonly resolved = computed<ResolvedAppearance>(() => {
    const preference = this.current();
    if (preference !== 'system') {
      return preference;
    }
    return this.systemDark() ? 'dark' : 'light';
  });

  constructor() {
    this.apply(this.current());
    this.watchSystem();
  }

  setPreference(preference: AppearancePreference): void {
    this.current.set(preference);
    this.apply(preference);
    try {
      if (preference === 'system') {
        localStorage.removeItem(storageKey);
      } else {
        localStorage.setItem(storageKey, preference);
      }
    } catch {
      // Storage can be unavailable (private mode); the choice still applies for this session.
    }
  }

  /**
   * Flips what is on screen in one click. Choosing the OS appearance goes back to
   * "system", so the console keeps following later OS changes.
   */
  toggle(): void {
    const next: ResolvedAppearance = this.resolved() === 'dark' ? 'light' : 'dark';
    const system: ResolvedAppearance = this.systemDark() ? 'dark' : 'light';
    this.setPreference(next === system ? 'system' : next);
  }

  private watchSystem(): void {
    const query = this.document.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');
    if (!query) {
      return;
    }
    this.systemDark.set(query.matches);
    const onChange = (event: MediaQueryListEvent) => this.systemDark.set(event.matches);
    query.addEventListener?.('change', onChange);
    inject(DestroyRef).onDestroy(() => query.removeEventListener?.('change', onChange));
  }

  private restore(): AppearancePreference {
    try {
      const stored = localStorage.getItem(storageKey);
      return preferences.includes(stored as AppearancePreference)
        ? (stored as AppearancePreference)
        : 'system';
    } catch {
      return 'system';
    }
  }

  private apply(preference: AppearancePreference): void {
    const root = this.document.documentElement;
    if (preference === 'system') {
      delete root.dataset['theme'];
    } else {
      root.dataset['theme'] = preference;
    }
  }
}
