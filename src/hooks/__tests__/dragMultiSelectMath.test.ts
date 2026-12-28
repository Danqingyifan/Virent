import { describe, expect, it } from 'vitest';
import {
  computeDragRangeSelection,
  computeEdgeAutoScrollDelta,
  findHitIndexFromLayouts,
  reconcileScrollOffsetOnNativeScroll,
  type RowLayoutBox,
} from '@/hooks/dragMultiSelectMath';

describe('dragMultiSelectMath', () => {
  it('computes forward, retracted, upward, and deselect ranges accurately', () => {
    const groups = [['0'], ['1'], ['2'], ['3'], ['4'], ['5'], ['6']];
    const base = new Set(['0']);

    // Forward drag [2..6]
    const fwd = computeDragRangeSelection({
      orderedKeyGroups: groups,
      baseSelection: base,
      anchorIndex: 2,
      currentIndex: 6,
      action: 'SELECT',
    });
    expect(Array.from(fwd).sort()).toEqual(['0', '2', '3', '4', '5', '6']);

    // Retract finger from 6 back to 4 -> 5 and 6 cleanly revert to baseSelection
    const retracted = computeDragRangeSelection({
      orderedKeyGroups: groups,
      baseSelection: base,
      anchorIndex: 2,
      currentIndex: 4,
      action: 'SELECT',
    });
    expect(Array.from(retracted).sort()).toEqual(['0', '2', '3', '4']);

    // Upward drag [5..1]
    const upward = computeDragRangeSelection({
      orderedKeyGroups: groups,
      baseSelection: new Set(),
      anchorIndex: 5,
      currentIndex: 1,
      action: 'SELECT',
    });
    expect(Array.from(upward).sort()).toEqual(['1', '2', '3', '4', '5']);

    // Deselect range starting on already-selected item
    const deselect = computeDragRangeSelection({
      orderedKeyGroups: groups,
      baseSelection: new Set(['0', '1', '2', '3', '4']),
      anchorIndex: 3,
      currentIndex: 1,
      action: 'DESELECT',
    });
    expect(Array.from(deselect).sort()).toEqual(['0', '4']);
  });

  it('supports stacked multi-key groups in computeDragRangeSelection', () => {
    const groups = [['a1', 'a2'], ['b1'], ['c1', 'c2', 'c3']];
    const sel = computeDragRangeSelection({
      orderedKeyGroups: groups,
      baseSelection: new Set(['x']),
      anchorIndex: 0,
      currentIndex: 1,
      action: 'SELECT',
    });
    expect(Array.from(sel).sort()).toEqual(['a1', 'a2', 'b1', 'x']);

    const desel = computeDragRangeSelection({
      orderedKeyGroups: groups,
      baseSelection: sel,
      anchorIndex: 0,
      currentIndex: 0,
      action: 'DESELECT',
    });
    expect(Array.from(desel).sort()).toEqual(['b1', 'x']);
  });

  it('maps pointer position to row and column indices across gaps and clamps bounds', () => {
    const rowLayouts = new Map<number, RowLayoutBox>([
      [0, { y: 0, height: 100 }],
      [1, { y: 110, height: 100 }],
      [2, { y: 220, height: 100 }],
    ]);

    // 1-column list
    expect(
      findHitIndexFromLayouts({
        relativeY: 150,
        localX: 100,
        containerWidth: 360,
        columns: 1,
        itemCount: 3,
        rowLayouts,
      }),
    ).toBe(1);

    // Gap between row 0 and row 1 picks closest row
    expect(
      findHitIndexFromLayouts({
        relativeY: 103,
        localX: 100,
        containerWidth: 360,
        columns: 1,
        itemCount: 3,
        rowLayouts,
      }),
    ).toBe(0);

    // Above top & below bottom clamp
    expect(
      findHitIndexFromLayouts({
        relativeY: -40,
        localX: 100,
        containerWidth: 360,
        columns: 1,
        itemCount: 3,
        rowLayouts,
      }),
    ).toBe(0);
    expect(
      findHitIndexFromLayouts({
        relativeY: 500,
        localX: 100,
        containerWidth: 360,
        columns: 1,
        itemCount: 3,
        rowLayouts,
      }),
    ).toBe(2);

    // 2-column grid with odd itemCount=5
    expect(
      findHitIndexFromLayouts({
        relativeY: 150,
        localX: 50,
        containerWidth: 360,
        columns: 2,
        itemCount: 5,
        rowLayouts,
      }),
    ).toBe(2);
    expect(
      findHitIndexFromLayouts({
        relativeY: 150,
        localX: 250,
        containerWidth: 360,
        columns: 2,
        itemCount: 5,
        rowLayouts,
      }),
    ).toBe(3);
    // Row 2 right column clamps to last valid item (4)
    expect(
      findHitIndexFromLayouts({
        relativeY: 260,
        localX: 300,
        containerWidth: 360,
        columns: 2,
        itemCount: 5,
        rowLayouts,
      }),
    ).toBe(4);
  });

  it('computes smooth accelerating edge auto-scroll deltas', () => {
    // Middle safe zone -> 0
    expect(
      computeEdgeAutoScrollDelta({
        localY: 300,
        viewportHeight: 600,
        dtMs: 16.67,
      }),
    ).toBe(0);

    // Top zone accelerates negatively closer to y=0
    const topSlow = computeEdgeAutoScrollDelta({
      localY: 70,
      viewportHeight: 600,
      dtMs: 16.67,
    });
    const topFast = computeEdgeAutoScrollDelta({
      localY: 5,
      viewportHeight: 600,
      dtMs: 16.67,
    });
    expect(topSlow).toBeLessThan(0);
    expect(topFast).toBeLessThan(topSlow);

    // Bottom zone accelerates positively closer to viewportHeight
    const botSlow = computeEdgeAutoScrollDelta({
      localY: 510,
      viewportHeight: 600,
      dtMs: 16.67,
    });
    const botFast = computeEdgeAutoScrollDelta({
      localY: 595,
      viewportHeight: 600,
      dtMs: 16.67,
    });
    expect(botSlow).toBeGreaterThan(0);
    expect(botFast).toBeGreaterThan(botSlow);

    // dtMs scaling (capped at 2x to avoid sudden lurches after frame drops)
    const doubleDt = computeEdgeAutoScrollDelta({
      localY: 5,
      viewportHeight: 600,
      dtMs: 33.34,
    });
    expect(Math.abs(doubleDt / topFast - 2)).toBeLessThan(0.05);

    const hugeDt = computeEdgeAutoScrollDelta({
      localY: 5,
      viewportHeight: 600,
      dtMs: 120,
    });
    expect(hugeDt).toBeCloseTo(doubleDt, 5);
  });

  it('ignores stale native onScroll offsets while dragging and syncs when idle', () => {
    // Active auto-scroll moved JS offset to 490; delayed native event arrives with 436
    expect(
      reconcileScrollOffsetOnNativeScroll({
        currentOffset: 490,
        nativeOffset: 436,
        isDragging: true,
      }),
    ).toBe(490);

    // Once drag ends, native scroll offset is accepted again
    expect(
      reconcileScrollOffsetOnNativeScroll({
        currentOffset: 490,
        nativeOffset: 520,
        isDragging: false,
      }),
    ).toBe(520);
  });
});
