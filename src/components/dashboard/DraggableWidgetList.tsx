import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  GestureResponderEvent,
  LayoutAnimation,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Vibration,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  DASHBOARD_WIDGET_CATALOG,
  DashboardWidgetId,
} from '@/engine/dashboardWidgets';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import { dashboardEditorMessages as copy } from '@/i18n/messages/dashboardEditor';
import { useTranslation } from '@/i18n/useTranslation';

const ITEM_GAP = 22;

interface DraggableWidgetListProps {
  widgetIds: DashboardWidgetId[];
  isEditing: boolean;
  onDragStateChange: (dragging: boolean) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onHideWidget: (id: DashboardWidgetId) => void;
  renderContent: (id: DashboardWidgetId) => React.ReactNode;
}

function triggerHaptic(ms: number) {
  if (Platform.OS !== 'web') {
    try {
      Vibration.vibrate(ms);
    } catch {
      // ignore if vibrator unavailable
    }
  }
}

function animateLayout() {
  if (Platform.OS !== 'web') {
    try {
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    } catch {
      // ignore on unsupported platforms
    }
  }
}

interface DraggableWidgetRowProps {
  id: DashboardWidgetId;
  title: string;
  isEditing: boolean;
  showTopDivider: boolean;
  isDragging: boolean;
  dragY: Animated.Value;
  onMeasureHeight: (id: DashboardWidgetId, height: number) => void;
  onTouchStart: (id: DashboardWidgetId, pageX: number, pageY: number) => void;
  onTouchMove: (id: DashboardWidgetId, pageX: number, pageY: number) => void;
  onTouchEndOrCancel: (id: DashboardWidgetId) => void;
  onShouldMove: (id: DashboardWidgetId) => boolean;
  onPanGrant: (id: DashboardWidgetId) => void;
  onDragMove: (id: DashboardWidgetId, dy: number) => void;
  onPanFinish: (id: DashboardWidgetId) => void;
  onHide: () => void;
  children: React.ReactNode;
}

const HOLD_TO_DRAG_MS = 150;
const SCROLL_CANCEL_PX = 10;

function DraggableWidgetRow({
  id,
  title,
  isEditing,
  showTopDivider,
  isDragging,
  dragY,
  onMeasureHeight,
  onTouchStart,
  onTouchMove,
  onTouchEndOrCancel,
  onShouldMove,
  onPanGrant,
  onDragMove,
  onPanFinish,
  onHide,
  children,
}: DraggableWidgetRowProps) {
  const { t } = useTranslation();
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: () => onShouldMove(id),
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          onPanGrant(id);
        },
        onPanResponderMove: (_, gestureState) => {
          onDragMove(id, gestureState.dy);
        },
        onPanResponderRelease: () => {
          onPanFinish(id);
        },
        onPanResponderTerminate: () => {
          onPanFinish(id);
        },
      }),
    [id, onDragMove, onPanFinish, onPanGrant, onShouldMove],
  );

  const animatedStyle = isDragging
    ? {
        transform: [{ translateY: dragY }, { scale: 1.02 }],
        zIndex: 100,
        elevation: 12,
      }
    : undefined;

  return (
    <Animated.View
      onLayout={(e) => onMeasureHeight(id, e.nativeEvent.layout.height)}
      style={[
        styles.rowWrap,
        showTopDivider && styles.rowWrapDivided,
        isEditing && styles.rowWrapEditing,
        isDragging && styles.rowWrapDragging,
        animatedStyle,
      ]}
    >
      {isEditing ? (
        <>
          <View
            onTouchStart={(event: GestureResponderEvent) => {
              onTouchStart(
                id,
                event.nativeEvent.pageX,
                event.nativeEvent.pageY,
              );
            }}
            onTouchMove={(event: GestureResponderEvent) => {
              onTouchMove(
                id,
                event.nativeEvent.pageX,
                event.nativeEvent.pageY,
              );
            }}
            onTouchEnd={() => onTouchEndOrCancel(id)}
            onTouchCancel={() => onTouchEndOrCancel(id)}
            accessibilityLabel={t(copy.reorder, title)}
            {...panResponder.panHandlers}
          >
            <View pointerEvents="none" style={styles.editingBodyDim}>
              {children}
            </View>
          </View>
          <Pressable
            onPress={onHide}
            hitSlop={8}
            style={styles.removeBadge}
            accessibilityRole="button"
            accessibilityLabel={t(copy.hide, title)}
          >
            <Ionicons name="remove" size={16} color={COLORS.onColorText} />
          </Pressable>
        </>
      ) : (
        children
      )}
    </Animated.View>
  );
}

export function DraggableWidgetList({
  widgetIds,
  isEditing,
  onDragStateChange,
  onReorder,
  onHideWidget,
  renderContent,
}: DraggableWidgetListProps) {
  const { t } = useTranslation();
  const styles = useThemedStyles(createStyles);
  const [draggingId, setDraggingId] = useState<DashboardWidgetId | null>(null);
  const [dragY] = useState(() => new Animated.Value(0));

  if (!isEditing && draggingId !== null) {
    setDraggingId(null);
  }

  const heightsRef = useRef<Record<string, number>>({});
  const widgetIdsRef = useRef(widgetIds);
  const activeIdRef = useRef<DashboardWidgetId | null>(null);
  const armedIdRef = useRef<DashboardWidgetId | null>(null);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchOriginRef = useRef<{
    id: DashboardWidgetId;
    x: number;
    y: number;
  } | null>(null);
  const panGrantedRef = useRef(false);
  const cumulativeOffsetRef = useRef(0);

  const onDragStateChangeRef = useRef(onDragStateChange);
  const onReorderRef = useRef(onReorder);

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    widgetIdsRef.current = widgetIds;
  }, [widgetIds]);

  useEffect(() => {
    onDragStateChangeRef.current = onDragStateChange;
    onReorderRef.current = onReorder;
  }, [onDragStateChange, onReorder]);

  useEffect(() => {
    if (!isEditing) {
      clearHoldTimer();
      touchOriginRef.current = null;
      armedIdRef.current = null;
      panGrantedRef.current = false;
      activeIdRef.current = null;
      cumulativeOffsetRef.current = 0;
      dragY.stopAnimation();
      dragY.setValue(0);
      onDragStateChangeRef.current(false);
    }
    return () => {
      clearHoldTimer();
    };
  }, [clearHoldTimer, dragY, isEditing]);

  const handleMeasureHeight = useCallback(
    (id: DashboardWidgetId, height: number) => {
      if (height > 0) {
        heightsRef.current[id] = height;
      }
    },
    [],
  );

  const handleDragStart = useCallback(
    (id: DashboardWidgetId) => {
      activeIdRef.current = id;
      cumulativeOffsetRef.current = 0;
      dragY.setValue(0);
      setDraggingId(id);
      onDragStateChangeRef.current(true);
      triggerHaptic(18);
    },
    [dragY],
  );

  const handleDragMove = useCallback(
    (id: DashboardWidgetId, dy: number) => {
      if (armedIdRef.current !== id) return;
      const activeId = activeIdRef.current;
      if (!activeId) return;

      const ids = widgetIdsRef.current;
      const currentIndex = ids.indexOf(activeId);
      if (currentIndex < 0) return;

      const effectiveDy = dy - cumulativeOffsetRef.current;
      dragY.setValue(effectiveDy);

      // Check swap with previous item
      if (currentIndex > 0) {
        const prevId = ids[currentIndex - 1];
        const prevHeight = heightsRef.current[prevId] ?? 120;
        const threshold = prevHeight * 0.48 + ITEM_GAP * 0.5;
        if (effectiveDy < -threshold) {
          animateLayout();
          const nextIds = [...ids];
          [nextIds[currentIndex - 1], nextIds[currentIndex]] = [
            nextIds[currentIndex],
            nextIds[currentIndex - 1],
          ];
          widgetIdsRef.current = nextIds;
          onReorderRef.current(currentIndex, currentIndex - 1);
          cumulativeOffsetRef.current -= prevHeight + ITEM_GAP;
          dragY.setValue(dy - cumulativeOffsetRef.current);
          triggerHaptic(10);
          return;
        }
      }

      // Check swap with next item
      if (currentIndex < ids.length - 1) {
        const nextId = ids[currentIndex + 1];
        const nextHeight = heightsRef.current[nextId] ?? 120;
        const threshold = nextHeight * 0.48 + ITEM_GAP * 0.5;
        if (effectiveDy > threshold) {
          animateLayout();
          const nextIds = [...ids];
          [nextIds[currentIndex], nextIds[currentIndex + 1]] = [
            nextIds[currentIndex + 1],
            nextIds[currentIndex],
          ];
          widgetIdsRef.current = nextIds;
          onReorderRef.current(currentIndex, currentIndex + 1);
          cumulativeOffsetRef.current += nextHeight + ITEM_GAP;
          dragY.setValue(dy - cumulativeOffsetRef.current);
          triggerHaptic(10);
        }
      }
    },
    [dragY],
  );

  const handleDragEnd = useCallback(() => {
    activeIdRef.current = null;
    cumulativeOffsetRef.current = 0;
    Animated.spring(dragY, {
      toValue: 0,
      useNativeDriver: true,
      friction: 9,
      tension: 90,
    }).start(() => {
      setDraggingId(null);
      onDragStateChangeRef.current(false);
    });
  }, [dragY]);

  const handleTouchStart = useCallback(
    (id: DashboardWidgetId, pageX: number, pageY: number) => {
      if (!isEditing) return;
      touchOriginRef.current = { id, x: pageX, y: pageY };
      armedIdRef.current = null;
      panGrantedRef.current = false;
      clearHoldTimer();
      holdTimerRef.current = setTimeout(() => {
        holdTimerRef.current = null;
        armedIdRef.current = id;
        handleDragStart(id);
      }, HOLD_TO_DRAG_MS);
    },
    [clearHoldTimer, handleDragStart, isEditing],
  );

  const handleTouchMove = useCallback(
    (id: DashboardWidgetId, pageX: number, pageY: number) => {
      if (
        !isEditing ||
        armedIdRef.current !== null ||
        !touchOriginRef.current ||
        touchOriginRef.current.id !== id
      ) {
        return;
      }
      const dx = Math.abs(pageX - touchOriginRef.current.x);
      const dy = Math.abs(pageY - touchOriginRef.current.y);
      if (dx > SCROLL_CANCEL_PX || dy > SCROLL_CANCEL_PX) {
        clearHoldTimer();
      }
    },
    [clearHoldTimer, isEditing],
  );

  const handleTouchEndOrCancel = useCallback(
    (id: DashboardWidgetId) => {
      clearHoldTimer();
      if (touchOriginRef.current?.id === id) {
        touchOriginRef.current = null;
      }
      if (armedIdRef.current === id && !panGrantedRef.current) {
        armedIdRef.current = null;
        handleDragEnd();
      }
    },
    [clearHoldTimer, handleDragEnd],
  );

  const handleShouldMove = useCallback(
    (id: DashboardWidgetId) => armedIdRef.current === id,
    [],
  );

  const handlePanGrant = useCallback((id: DashboardWidgetId) => {
    if (armedIdRef.current === id) {
      panGrantedRef.current = true;
    }
  }, []);

  const handlePanFinish = useCallback(
    (id: DashboardWidgetId) => {
      if (armedIdRef.current !== id && activeIdRef.current !== id) return;
      clearHoldTimer();
      touchOriginRef.current = null;
      armedIdRef.current = null;
      panGrantedRef.current = false;
      handleDragEnd();
    },
    [clearHoldTimer, handleDragEnd],
  );

  return (
    <View style={styles.list}>
      {widgetIds.map((id, index) => {
        const meta = DASHBOARD_WIDGET_CATALOG.find((m) => m.id === id);
        const showTopDivider =
          !isEditing && index > 0 && widgetIds[index - 1] !== 'HERO_NAV';
        return (
          <DraggableWidgetRow
            key={id}
            id={id}
            title={meta ? t(meta.title) : id}
            isEditing={isEditing}
            showTopDivider={showTopDivider}
            isDragging={draggingId === id}
            dragY={dragY}
            onMeasureHeight={handleMeasureHeight}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEndOrCancel={handleTouchEndOrCancel}
            onShouldMove={handleShouldMove}
            onPanGrant={handlePanGrant}
            onDragMove={handleDragMove}
            onPanFinish={handlePanFinish}
            onHide={() => {
              animateLayout();
              onHideWidget(id);
              triggerHaptic(14);
            }}
          >
            {renderContent(id)}
          </DraggableWidgetRow>
        );
      })}
    </View>
  );
}

const createStyles = (COLORS: ThemeColors, isDark: boolean) =>
  StyleSheet.create({
    list: {
      gap: ITEM_GAP,
    },
    rowWrap: {
      borderRadius: RADIUS.lg,
      position: 'relative',
      overflow: 'visible',
    },
    rowWrapDivided: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: COLORS.border,
      paddingTop: 20,
    },
    rowWrapEditing: {
      backgroundColor: COLORS.surface,
      borderWidth: 1,
      borderColor: COLORS.borderActive,
      padding: SPACING.lg,
    },
    rowWrapDragging: {
      borderColor: COLORS.accent,
      shadowColor: '#000000',
      shadowOpacity: isDark ? 0.45 : 0.18,
      shadowRadius: 16,
      shadowOffset: { width: 0, height: 8 },
    },
    removeBadge: {
      position: 'absolute',
      top: -8,
      right: -8,
      width: 24,
      height: 24,
      borderRadius: 12,
      backgroundColor: COLORS.red,
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 20,
      elevation: 6,
    },
    editingBodyDim: {
      opacity: 0.92,
    },
  });
