import { type ComponentRef, useEffect, useState } from 'react';
import {
  GestureResponderEvent,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Vibration,
  View,
} from 'react-native';
import {
  computeDragRangeSelection,
  computeEdgeAutoScrollDelta,
  findHitIndexFromLayouts,
  reconcileScrollOffsetOnNativeScroll,
  type RowLayoutBox,
} from '@/hooks/dragMultiSelectMath';

type ViewInstance = ComponentRef<typeof View>;
type ScrollableNode =
  | { scrollTo: (opts: { y: number; animated?: boolean }) => void }
  | { scrollToOffset: (opts: { offset: number; animated?: boolean }) => void };

export interface UseDragMultiSelectOptions {
  /** For each visual item index, the underlying selection key(s) (1 key for single items, N keys for stacked groups). */
  orderedKeyGroups: readonly (readonly string[])[];
  /** Currently selected keys. */
  selectedKeys: ReadonlySet<string>;
  /** Number of columns (1 for list, 2 for grid). */
  columns?: number;
  /** Called whenever drag enters selection mode or updates the selection set. */
  onSelectionChange: (nextSelected: Set<string>) => void;
  /** Called when drag starts so caller sets selectionMode = true. */
  onEnterSelectionMode: () => void;
  /** Top/bottom auto-scroll edge zones in px (optional). */
  topEdgeZone?: number;
  bottomEdgeZone?: number;
}

function createDragMultiSelectController(
  onDraggingChange: (dragging: boolean) => void,
) {
  let containerNode: ViewInstance | null = null;
  let scrollNode: ScrollableNode | null = null;
  let containerRect = { x: 0, y: 0, width: 0, height: 0 };
  let scrollOffset = 0;
  let viewportHeight = 0;
  let contentHeight = 0;
  let listOriginY = 0;
  const rowLayouts = new Map<number, RowLayoutBox>();

  let isDragging = false;
  let anchorIndex: number | null = null;
  let lastHitIndex: number | null = null;
  let dragAction: 'SELECT' | 'DESELECT' = 'SELECT';
  let baseSelection = new Set<string>();
  let pointer: { pageX: number; pageY: number } | null = null;
  let rafId: number | null = null;
  let lastFrameTime = 0;

  let latestOptions: UseDragMultiSelectOptions = {
    orderedKeyGroups: [],
    selectedKeys: new Set(),
    columns: 1,
    onSelectionChange: () => {},
    onEnterSelectionMode: () => {},
    topEdgeZone: 84,
    bottomEdgeZone: 108,
  };

  const stopAutoScrollLoop = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameTime = 0;
  };

  const endDrag = () => {
    stopAutoScrollLoop();
    pointer = null;
    anchorIndex = null;
    lastHitIndex = null;
    if (isDragging) {
      isDragging = false;
      onDraggingChange(false);
    }
  };

  const measureContainer = () => {
    containerNode?.measureInWindow((x, y, width, height) => {
      containerRect = { x, y, width, height };
      if (height > 0) viewportHeight = height;
    });
  };

  const applyPointer = (pageX: number, pageY: number) => {
    if (!isDragging || anchorIndex === null) return;
    const localX = pageX - containerRect.x;
    const localY = pageY - containerRect.y;
    const relativeY = localY + scrollOffset - listOriginY;

    const groups = latestOptions.orderedKeyGroups;
    const hit = findHitIndexFromLayouts({
      relativeY,
      localX,
      containerWidth: containerRect.width,
      columns: latestOptions.columns ?? 1,
      itemCount: groups.length,
      rowLayouts,
    });
    if (hit === null || hit === lastHitIndex) return;

    lastHitIndex = hit;
    const next = computeDragRangeSelection({
      orderedKeyGroups: groups,
      baseSelection,
      anchorIndex,
      currentIndex: hit,
      action: dragAction,
    });
    latestOptions.onSelectionChange(next);
  };

  const ensureAutoScrollLoop = () => {
    if (rafId !== null || !isDragging) return;

    const tick = (nowMs: number) => {
      if (!isDragging || !pointer) {
        rafId = null;
        lastFrameTime = 0;
        return;
      }

      const dtMs = lastFrameTime > 0 ? nowMs - lastFrameTime : 16.67;
      lastFrameTime = nowMs;

      const localY = pointer.pageY - containerRect.y;
      const effectiveViewport = viewportHeight || containerRect.height;
      const delta = computeEdgeAutoScrollDelta({
        localY,
        viewportHeight: effectiveViewport,
        dtMs,
        topZone: latestOptions.topEdgeZone ?? 84,
        bottomZone: latestOptions.bottomEdgeZone ?? 108,
      });

      if (delta === 0) {
        rafId = null;
        lastFrameTime = 0;
        return;
      }

      const maxScroll = Math.max(0, contentHeight - effectiveViewport);
      const nextY = Math.max(0, Math.min(maxScroll, scrollOffset + delta));
      if (Math.abs(nextY - scrollOffset) <= 0.2) {
        rafId = null;
        lastFrameTime = 0;
        return;
      }

      scrollOffset = nextY;
      if (scrollNode) {
        if ('scrollTo' in scrollNode) {
          scrollNode.scrollTo({ y: nextY, animated: false });
        } else {
          scrollNode.scrollToOffset({ offset: nextY, animated: false });
        }
      }
      applyPointer(pointer.pageX, pointer.pageY);

      rafId = requestAnimationFrame(tick);
    };

    lastFrameTime = 0;
    rafId = requestAnimationFrame(tick);
  };

  const startDragAtIndex = (
    index: number,
    alreadyInSelectionMode: boolean,
  ) => {
    const groups = latestOptions.orderedKeyGroups;
    if (index < 0 || index >= groups.length) return;

    measureContainer();
    if (Platform.OS === 'android') {
      try {
        Vibration.vibrate(18);
      } catch {
        // Ignore devices without vibrator permission/hardware
      }
    }

    const targetKeys = groups[index] ?? [];
    const currentSelected = latestOptions.selectedKeys;
    dragAction =
      alreadyInSelectionMode &&
      targetKeys.length > 0 &&
      targetKeys.every((k) => currentSelected.has(k))
        ? 'DESELECT'
        : 'SELECT';

    baseSelection = new Set(currentSelected);
    anchorIndex = index;
    lastHitIndex = index;
    isDragging = true;
    onDraggingChange(true);

    latestOptions.onEnterSelectionMode();
    const initialNext = computeDragRangeSelection({
      orderedKeyGroups: groups,
      baseSelection,
      anchorIndex: index,
      currentIndex: index,
      action: dragAction,
    });
    latestOptions.onSelectionChange(initialNext);
  };

  const containerResponderProps = {
    onLayout: (e: LayoutChangeEvent) => {
      viewportHeight = e.nativeEvent.layout.height;
      measureContainer();
    },
    onMoveShouldSetResponderCapture: () => isDragging,
    onResponderTerminationRequest: () => false,
    onResponderMove: (e: GestureResponderEvent) => {
      if (!isDragging) return;
      const { pageX, pageY } = e.nativeEvent;
      pointer = { pageX, pageY };
      applyPointer(pageX, pageY);

      const localY = pageY - containerRect.y;
      const effectiveViewport = viewportHeight || containerRect.height;
      const inEdge =
        localY < (latestOptions.topEdgeZone ?? 84) ||
        localY > effectiveViewport - (latestOptions.bottomEdgeZone ?? 108);
      if (inEdge) {
        ensureAutoScrollLoop();
      } else {
        stopAutoScrollLoop();
      }
    },
    onResponderRelease: endDrag,
    onResponderTerminate: endDrag,
    onTouchEnd: () => {
      if (isDragging) endDrag();
    },
    onTouchCancel: () => {
      if (isDragging) endDrag();
    },
  };

  return {
    updateOptions: (opts: UseDragMultiSelectOptions) => {
      latestOptions = opts;
    },
    dispose: stopAutoScrollLoop,
    bindContainer: (node: ViewInstance | null) => {
      containerNode = node;
    },
    bindScroller: (node: ScrollableNode | null) => {
      scrollNode = node;
    },
    containerResponderProps,
    handleScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollOffset = reconcileScrollOffsetOnNativeScroll({
        currentOffset: scrollOffset,
        nativeOffset: e.nativeEvent.contentOffset.y,
        isDragging,
      });
      viewportHeight = e.nativeEvent.layoutMeasurement.height;
      contentHeight = e.nativeEvent.contentSize.height;
    },
    handleContentSizeChange: (_w: number, h: number) => {
      contentHeight = h;
    },
    registerRowLayout: (rowIndex: number, y: number, height: number) => {
      rowLayouts.set(rowIndex, { y, height });
    },
    clearRowLayouts: () => {
      rowLayouts.clear();
    },
    pruneRowLayouts: (validRowCount: number) => {
      for (const rowIdx of rowLayouts.keys()) {
        if (rowIdx < 0 || rowIdx >= validRowCount) {
          rowLayouts.delete(rowIdx);
        }
      }
    },
    setListOriginY: (y: number) => {
      listOriginY = y;
    },
    startDragAtIndex,
    endDrag,
  };
}

export function useDragMultiSelect(options: UseDragMultiSelectOptions) {
  const [isDragging, setIsDragging] = useState(false);
  const [controller] = useState(() =>
    createDragMultiSelectController(setIsDragging),
  );

  useEffect(() => {
    controller.updateOptions(options);
  });

  useEffect(() => () => controller.dispose(), [controller]);

  return {
    isDragging,
    bindContainer: controller.bindContainer,
    bindScroller: controller.bindScroller,
    containerResponderProps: controller.containerResponderProps,
    handleScroll: controller.handleScroll,
    handleContentSizeChange: controller.handleContentSizeChange,
    registerRowLayout: controller.registerRowLayout,
    clearRowLayouts: controller.clearRowLayouts,
    pruneRowLayouts: controller.pruneRowLayouts,
    setListOriginY: controller.setListOriginY,
    startDragAtIndex: controller.startDragAtIndex,
    endDrag: controller.endDrag,
  };
}
