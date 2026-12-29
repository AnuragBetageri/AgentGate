import { TestBed } from '@angular/core/testing';
import { Appearance } from './appearance';

const storageKey = 'ag-appearance';
const originalMatchMedia = window.matchMedia;

function mockSystemDark(dark: boolean): void {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: dark,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as unknown as typeof window.matchMedia;
}

describe('Appearance', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset['theme'];
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('follows the system appearance by default', () => {
    const appearance = TestBed.inject(Appearance);

    expect(appearance.preference()).toBe('system');
    expect(document.documentElement.dataset['theme']).toBeUndefined();
  });

  it('applies and remembers an explicit appearance', () => {
    TestBed.inject(Appearance).setPreference('dark');

    expect(document.documentElement.dataset['theme']).toBe('dark');
    expect(localStorage.getItem(storageKey)).toBe('dark');

    TestBed.resetTestingModule();
    delete document.documentElement.dataset['theme'];
    expect(TestBed.inject(Appearance).preference()).toBe('dark');
    expect(document.documentElement.dataset['theme']).toBe('dark');
  });

  it('toggle always flips the visible appearance and returns to system when it matches the OS', () => {
    mockSystemDark(false);
    const appearance = TestBed.inject(Appearance);
    expect(appearance.resolved()).toBe('light');

    appearance.toggle();
    expect(appearance.preference()).toBe('dark');
    expect(appearance.resolved()).toBe('dark');
    expect(document.documentElement.dataset['theme']).toBe('dark');

    appearance.toggle();
    expect(appearance.preference()).toBe('system');
    expect(appearance.resolved()).toBe('light');
    expect(document.documentElement.dataset['theme']).toBeUndefined();
    expect(localStorage.getItem(storageKey)).toBeNull();
  });

  it('toggles to light first when the OS is dark', () => {
    mockSystemDark(true);
    const appearance = TestBed.inject(Appearance);
    expect(appearance.resolved()).toBe('dark');

    appearance.toggle();
    expect(appearance.preference()).toBe('light');
    expect(appearance.resolved()).toBe('light');
  });

  it('ignores an unknown stored value', () => {
    localStorage.setItem(storageKey, 'sepia');

    expect(TestBed.inject(Appearance).preference()).toBe('system');
  });
});
