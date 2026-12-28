export interface RowLayoutBox {
  y: number;
  height: number;
}

export function computeDragRangeSelection(params: {
  orderedKeyGroups: readonly (readonly string[])[];
  baseSelection: ReadonlySet<string>;
  anchorIndex: number;
  currentIndex: number;
  action: 'SELECT' | 'DESELECT';
}): Set<string> {
  const next = new Set(params.baseSelection);
  const count = params.orderedKeyGroups.length;
  if (count === 0) return next;

  const anchor = Math.max(0, Math.min(count - 1, params.anchorIndex));
  const current = Math.max(0, Math.min(count - 1, params.currentIndex));
  const start = Math.min(anchor, current);
  const end = Math.max(anchor, current);

  for (let i = start; i <= end; i++) {
    const keys = params.orderedKeyGroups[i];
    if (!keys) continue;
    for (const key of keys) {
      if (params.action === 'SELECT') {
        next.add(key);
      } else {
        next.delete(key);
      }
    }
  }

  return next;
}

export function findHitIndexFromLayouts(params: {
  relativeY: number;
  localX: number;
  containerWidth: number;
  columns: number;
  itemCount: number;
  rowLayouts: ReadonlyMap<number, RowLayoutBox>;
}): number | null {
  const { relativeY, localX, containerWidth, columns, itemCount, rowLayouts } =
    params;
  if (itemCount <= 0 || rowLayouts.size === 0) return null;

  const safeCols = Math.max(1, columns);
  let matchedRow: number | null = null;
  let closestRow: number | null = null;
  let minDistance = Number.POSITIVE_INFINITY;

  for (const [rowIdx, box] of rowLayouts.entries()) {
    if (rowIdx < 0 || rowIdx * safeCols >= itemCount) continue;
    const top = box.y;
    const bottom = box.y + box.height;
    if (relativeY >= top && relativeY <= bottom) {
      matchedRow = rowIdx;
      break;
    }
    const dist =
      relativeY < top ? top - relativeY : relativeY - bottom;
    if (dist < minDistance) {
      minDistance = dist;
      closestRow = rowIdx;
    }
  }

  const targetRow = matchedRow ?? closestRow;
  if (targetRow === null) return null;

  let col = 0;
  if (safeCols > 1) {
    const colWidth = containerWidth > 0 ? containerWidth / safeCols : 1;
    col = Math.max(0, Math.min(safeCols - 1, Math.floor(localX / colWidth)));
  }

  return Math.max(0, Math.min(itemCount - 1, targetRow * safeCols + col));
}

export function computeEdgeAutoScrollDelta(params: {
  localY: number;
  viewportHeight: number;
  dtMs: number;
  topZone?: number;
  bottomZone?: number;
  minSpeedPx?: number;
  maxSpeedPx?: number;
}): number {
  const {
    localY,
    viewportHeight,
    dtMs,
    topZone = 84,
    bottomZone = 108,
    minSpeedPx = 4,
    maxSpeedPx = 18,
  } = params;

  if (viewportHeight <= 0 || dtMs <= 0) return 0;

  const scale = Math.min(2, Math.max(0.25, dtMs / 16.67));

  if (localY < topZone) {
    const t = Math.max(0, Math.min(1, (topZone - localY) / topZone));
    return -(minSpeedPx + (maxSpeedPx - minSpeedPx) * t * t) * scale;
  }

  if (localY > viewportHeight - bottomZone) {
    const t = Math.max(
      0,
      Math.min(1, (localY - (viewportHeight - bottomZone)) / bottomZone),
    );
    return (minSpeedPx + (maxSpeedPx - minSpeedPx) * t * t) * scale;
  }

  return 0;
}

/**
 * While drag-selection auto-scroll is active, JS owns the authoritative scroll
 * offset and pushes it imperatively via scrollToOffset. Accepting delayed
 * asynchronous native onScroll callbacks during drag causes stale offsets to
 * overwrite the JS offset and visibly snap the list backwards.
 */
export function reconcileScrollOffsetOnNativeScroll(params: {
  currentOffset: number;
  nativeOffset: number;
  isDragging: boolean;
}): number {
  return params.isDragging ? params.currentOffset : params.nativeOffset;
}
