import { Pipe, PipeTransform } from '@angular/core';

/** Lists with more items than this show a filter field. */
export const listFilterThreshold = 5;

/**
 * Keeps items whose text contains every word of the query (case-insensitive).
 * Pure, so it only re-runs when the list, query or text function changes; pass a stable
 * text function (a class field), not an inline arrow.
 */
@Pipe({ name: 'filterList' })
export class FilterListPipe implements PipeTransform {
  transform<T>(items: readonly T[], query: string, text: (item: T) => string): readonly T[] {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) {
      return items;
    }
    return items.filter((item) => {
      const haystack = text(item).toLowerCase();
      return words.every((word) => haystack.includes(word));
    });
  }
}
