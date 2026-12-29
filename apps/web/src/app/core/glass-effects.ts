import { DOCUMENT, DestroyRef, Injectable, inject } from '@angular/core';

const litSelector = '.card, .login-card, .button';

/**
 * Moves the Liquid Glass specular light to follow the pointer. Uses native listeners
 * and requestAnimationFrame so pointer movement never triggers change detection.
 */
@Injectable({ providedIn: 'root' })
export class GlassEffects {
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private started = false;

  start(): void {
    const view = this.document.defaultView;
    if (this.started || !view?.requestAnimationFrame) {
      return;
    }
    this.started = true;

    let frame = 0;
    let pending: PointerEvent | null = null;
    const paint = () => {
      frame = 0;
      const event = pending;
      pending = null;
      const target = (event?.target as Element | null)?.closest?.(litSelector);
      if (!event || !(target instanceof HTMLElement)) {
        return;
      }
      const rect = target.getBoundingClientRect();
      target.style.setProperty('--ag-pointer-x', `${event.clientX - rect.left}px`);
      target.style.setProperty('--ag-pointer-y', `${event.clientY - rect.top}px`);
    };
    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'touch') {
        return;
      }
      pending = event;
      frame ||= view.requestAnimationFrame(paint);
    };

    this.document.addEventListener('pointermove', onPointerMove, { passive: true });
    this.destroyRef.onDestroy(() => {
      this.document.removeEventListener('pointermove', onPointerMove);
      if (frame) {
        view.cancelAnimationFrame(frame);
      }
    });
  }
}
