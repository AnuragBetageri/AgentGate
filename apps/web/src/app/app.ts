import {
  Component,
  DOCUMENT,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Appearance } from './core/appearance';
import { ConsoleAuth } from './core/console-auth';
import { GlassEffects } from './core/glass-effects';

interface NavItem {
  readonly path: string;
  readonly label: string;
  readonly adminOnly?: boolean;
}

const navItems: readonly NavItem[] = [
  { path: '/dashboard', label: 'Overview', adminOnly: true },
  { path: '/my-access', label: 'My access' },
  { path: '/temporary-access', label: 'Temporary access' },
  { path: '/approvals', label: 'Approvals' },
  { path: '/servers', label: 'Servers & tools', adminOnly: true },
  { path: '/roles', label: 'Roles & policies', adminOnly: true },
  { path: '/users', label: 'Users', adminOnly: true },
  { path: '/audit', label: 'Audit', adminOnly: true },
];

/** inline: links sit in the bar; stacked: links get their own row; compact: links live in a menu. */
type NavMode = 'inline' | 'stacked' | 'compact';

@Component({
  imports: [RouterLink, RouterLinkActive, RouterOutlet],
  selector: 'app-root',
  host: {
    '(document:keydown.escape)': 'closeMenu(true)',
    '(document:pointerdown)': 'onDocumentPointerDown($event)',
  },
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  readonly auth = inject(ConsoleAuth);
  readonly appearance = inject(Appearance);
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly glassEffects = inject(GlassEffects);

  protected readonly navItems = computed(() =>
    navItems.filter((item) => !item.adminOnly || this.auth.isAdmin()),
  );
  protected readonly appearanceAction = computed(() =>
    this.appearance.resolved() === 'dark'
      ? 'Switch to light appearance'
      : 'Switch to dark appearance',
  );
  protected readonly condensed = signal(false);
  protected readonly navMode = signal<NavMode>('inline');
  protected readonly menuOpen = signal(false);
  logoutError = '';

  private readonly topbar = viewChild<ElementRef<HTMLElement>>('topbar');
  private readonly menuButton = viewChild<ElementRef<HTMLButtonElement>>('menuButton');
  private activeLink: HTMLElement | null = null;
  private lensPulse = false;
  private resizeObserver: ResizeObserver | null = null;
  private observedTopbar: HTMLElement | null = null;
  private navWidth = { key: '', width: 0 };

  constructor() {
    afterNextRender(() => {
      this.glassEffects.start();
      this.watchScroll();
      void this.document.fonts?.ready.then(() => this.moveLens(true));
    });
    effect(() => this.observeTopbar(this.topbar()?.nativeElement ?? null));
    this.destroyRef.onDestroy(() => this.resizeObserver?.disconnect());
  }

  protected toggleMenu(): void {
    this.menuOpen.update((open) => !open);
  }

  protected closeMenu(restoreFocus = false): void {
    if (!this.menuOpen()) {
      return;
    }
    this.menuOpen.set(false);
    if (restoreFocus) {
      this.menuButton()?.nativeElement.focus();
    }
  }

  protected onDocumentPointerDown(event: PointerEvent): void {
    const topbar = this.topbar()?.nativeElement;
    if (this.menuOpen() && topbar && !topbar.contains(event.target as Node)) {
      this.closeMenu();
    }
  }

  async logout(): Promise<void> {
    this.logoutError = '';
    try {
      await this.auth.logout();
    } catch (error) {
      this.logoutError = error instanceof Error ? error.message : 'Sign out failed.';
    } finally {
      await this.router.navigateByUrl('/login');
    }
  }

  protected onActiveChange(active: boolean, link: HTMLElement): void {
    if (active) {
      this.activeLink = link;
      this.moveLens(false);
      return;
    }
    if (this.activeLink === link) {
      this.activeLink = null;
      // Another link may become active in the same turn; only hide if none did.
      queueMicrotask(() => {
        if (!this.activeLink) {
          link.parentElement?.querySelector('.nav-lens')?.classList.remove('is-visible');
        }
      });
    }
  }

  /** Slides the glass lens under the active link; the leading edge moves first so it stretches. */
  private moveLens(snap: boolean): void {
    const link = this.activeLink;
    const track = link?.parentElement;
    const lens = track?.querySelector<HTMLElement>('.nav-lens');
    if (!link || !track || !lens || !link.isConnected) {
      return;
    }

    const box = {
      left: link.offsetLeft,
      right: track.offsetWidth - link.offsetLeft - link.offsetWidth,
      top: link.offsetTop,
      bottom: track.offsetHeight - link.offsetTop - link.offsetHeight,
    };
    const previousLeft = Number.parseFloat(lens.style.getPropertyValue('--lens-left'));
    const previousTop = Number.parseFloat(lens.style.getPropertyValue('--lens-top'));
    const wasVisible = lens.classList.contains('is-visible');
    const shouldSnap = snap || !wasVisible || Number.isNaN(previousLeft);

    if (shouldSnap) {
      lens.classList.add('is-snapping');
    } else if (box.left !== previousLeft || box.top !== previousTop) {
      lens.dataset['direction'] =
        box.top !== previousTop
          ? box.top > previousTop
            ? 'down'
            : 'up'
          : box.left > previousLeft
            ? 'right'
            : 'left';
      this.lensPulse = !this.lensPulse;
      lens.dataset['pulse'] = this.lensPulse ? 'a' : 'b';
    }
    for (const [edge, value] of Object.entries(box)) {
      lens.style.setProperty(`--lens-${edge}`, `${value}px`);
    }
    lens.classList.add('is-visible');
    if (shouldSnap) {
      void lens.offsetWidth;
      lens.classList.remove('is-snapping');
    }
  }

  private observeTopbar(topbar: HTMLElement | null): void {
    if (topbar === this.observedTopbar || typeof ResizeObserver === 'undefined') {
      return;
    }
    this.resizeObserver?.disconnect();
    this.observedTopbar = topbar;
    this.menuOpen.set(false);
    if (!topbar) {
      return;
    }
    // Start inline so a new set of links (e.g. another role) is visible and can be measured.
    this.navMode.set('inline');
    this.resizeObserver ??= new ResizeObserver(() => {
      this.updateNavMode();
      this.moveLens(true);
    });
    this.resizeObserver.observe(topbar);
    const track = topbar.querySelector('.nav-track');
    if (track) {
      this.resizeObserver.observe(track);
    }
  }

  /**
   * Picks the nav layout from the links' natural (text) widths, so it never hides links and
   * adapts to however many links the signed-in role sees.
   */
  private updateNavMode(): void {
    const topbar = this.observedTopbar;
    const view = this.document.defaultView;
    const track = topbar?.querySelector<HTMLElement>('.nav-track');
    const brand = topbar?.querySelector<HTMLElement>('.brand');
    const brandName = topbar?.querySelector<HTMLElement>('.brand-name');
    const userMenu = topbar?.querySelector<HTMLElement>('.user-menu');
    if (!topbar || !view || !track || !brand || !brandName || !userMenu || !topbar.clientWidth) {
      return;
    }
    const px = (value: string) => Number.parseFloat(value) || 0;
    const bar = view.getComputedStyle(topbar);
    const needed = this.measureLinks(track, view, px);
    if (needed === null) {
      return;
    }
    const row = topbar.clientWidth - px(bar.paddingLeft) - px(bar.paddingRight);
    // Measure the brand at full width, even while the condensed bar hides its name.
    const brandWidth = brand.offsetWidth - brandName.offsetWidth + brandName.scrollWidth;
    const inlineSpace = row - brandWidth - userMenu.offsetWidth - 2 * px(bar.columnGap);

    let mode: NavMode = needed <= inlineSpace ? 'inline' : needed <= row ? 'stacked' : 'compact';
    // The compact bar hides the account controls, so its inline space is overstated; step
    // through "stacked" and re-measure with the full bar instead of flashing "inline".
    if (mode === 'inline' && this.navMode() === 'compact') {
      mode = 'stacked';
    }
    this.navMode.set(mode);
    if (mode !== 'compact') {
      this.menuOpen.set(false);
    }
  }

  /** Width the links need on one row; cached while the compact menu hides them. */
  private measureLinks(
    track: HTMLElement,
    view: Window,
    px: (value: string) => number,
  ): number | null {
    const links = Array.from(track.querySelectorAll<HTMLElement>('a'));
    const key = links.map((link) => link.textContent).join('|');
    if (track.getClientRects().length === 0) {
      return this.navWidth.key === key ? this.navWidth.width : null;
    }
    const range = this.document.createRange();
    const trackStyle = view.getComputedStyle(track);
    const linksWidth = links.reduce((total, link) => {
      const style = view.getComputedStyle(link);
      range.selectNodeContents(link);
      const textWidth = range.getBoundingClientRect?.().width ?? link.offsetWidth;
      return total + Math.ceil(textWidth) + px(style.paddingLeft) + px(style.paddingRight);
    }, 0);
    const width =
      linksWidth +
      px(trackStyle.columnGap) * Math.max(links.length - 1, 0) +
      px(trackStyle.paddingLeft) +
      px(trackStyle.paddingRight);
    this.navWidth = { key, width };
    return width;
  }

  private watchScroll(): void {
    const view = this.document.defaultView;
    if (!view) {
      return;
    }
    const onScroll = () => this.condensed.set(view.scrollY > 16);
    view.addEventListener('scroll', onScroll, { passive: true });
    this.destroyRef.onDestroy(() => view.removeEventListener('scroll', onScroll));
    onScroll();
  }
}
