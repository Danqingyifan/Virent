import { useCallback, useEffect, useRef } from 'react';
import { BackHandler } from 'react-native';
import { useFocusEffect } from 'expo-router';

/**
 * Attaches an Android hardware/gesture back listener only while the calling
 * screen is focused and `enabled` is true, preventing inactive tabs from
 * intercepting back presses.
 */
export function useFocusedBackHandler(
  enabled: boolean,
  onBack: () => boolean,
): void {
  const onBackRef = useRef(onBack);

  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);

  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      const sub = BackHandler.addEventListener('hardwareBackPress', () =>
        onBackRef.current(),
      );
      return () => sub.remove();
    }, [enabled]),
  );
}
