import React, { useCallback, useMemo, useState, useSyncExternalStore } from 'react';
import {
  Alert,
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  clearDiagLogs,
  type DiagLogEntry,
  DiagLevel,
  DiagScope,
  formatDiagLogsForExport,
  formatDiagTime,
  getDiagLogs,
  getDiagSinkStatus,
  subscribeDiagLogs,
} from '@/utils/diagLogger';
import { saveAndShareTextFile } from '@/utils/fileExport';
import { formatDateYmd } from '@/utils/dateInput';
import { MinimalDropdown } from '@/components/MinimalDropdown';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, SPACING, type ThemeColors } from '@/theme/tokens';
import { logsMessages as copy } from '@/i18n/messages/logs';
import { useTranslation } from '@/i18n/useTranslation';

import type { Message } from '@/i18n/language';

type FilterMode = 'ALL' | 'WEBVIEW' | 'STEAM' | 'API_MARKET' | 'ERRORS';

const FILTERS: { key: FilterMode; label: Message }[] = [
  { key: 'ALL', label: copy.all },
  { key: 'WEBVIEW', label: copy.webview },
  { key: 'STEAM', label: ['Steam', 'Steam'] },
  { key: 'API_MARKET', label: copy.marketApi },
  { key: 'ERRORS', label: copy.errors },
];

function levelColor(level: DiagLevel, colors: ThemeColors): string {
  if (level === 'ERROR') return colors.red;
  if (level === 'WARN') return colors.amber;
  return colors.accent;
}

const DiagLogRow = React.memo(function DiagLogRow({
  entry,
}: {
  entry: DiagLogEntry;
}) {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const color = levelColor(entry.level, colors);
  return (
    <View style={styles.logCard}>
      <View style={styles.logHeader}>
        <Text
          style={[
            styles.badge,
            {
              color,
              borderColor: color,
            },
          ]}
        >
          {entry.scope} · {entry.level}
        </Text>
        <Text style={styles.timeText}>{formatDiagTime(entry.ts)}</Text>
      </View>
      <Text style={styles.msgText} selectable>
        {entry.message}
      </Text>
      {entry.detail ? (
        <View style={styles.detailBox}>
          <Text style={styles.detailText} selectable>
            {entry.detail}
          </Text>
        </View>
      ) : null}
    </View>
  );
});

export default function DiagnosticLogsScreen() {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const logs = useSyncExternalStore(subscribeDiagLogs, getDiagLogs, getDiagLogs);
  const sinkStatus = getDiagSinkStatus();
  const [filter, setFilter] = useState<FilterMode>('ALL');
  const [feedback, setFeedback] = useState<string | null>(null);

  const filteredLogs = useMemo(() => {
    return logs.filter((entry) => {
      if (filter === 'ALL') return true;
      if (filter === 'ERRORS') {
        return entry.level === 'ERROR' || entry.level === 'WARN';
      }
      if (filter === 'API_MARKET') {
        return entry.scope === 'API' || entry.scope === 'MARKET';
      }
      return entry.scope === (filter as DiagScope);
    });
  }, [logs, filter]);

  const handleExport = async () => {
    try {
      const text = formatDiagLogsForExport(filter);
      const now = new Date();
      const stamp = formatDateYmd(
        now.getFullYear(),
        now.getMonth() + 1,
        now.getDate(),
      );
      const res = await saveAndShareTextFile(
        `cs-diag-logs-${stamp}.txt`,
        text,
        'text/plain;charset=utf-8',
      );
      setFeedback(
        res.delivered === 'DOWNLOAD'
          ? t(copy.exported)
          : t(copy.shared),
      );
    } catch (err) {
      Alert.alert(
        t(copy.export),
        err instanceof Error ? err.message : String(err),
      );
    }
  };

  const renderLogItem = useCallback(
    ({ item }: { item: DiagLogEntry }) => <DiagLogRow entry={item} />,
    [],
  );
  const keyExtractor = useCallback((item: DiagLogEntry) => item.id, []);

  return (
    <View style={styles.container}>
      {/* Info notice */}
      <View style={styles.noticeBar}>
        <Ionicons name="terminal-outline" size={16} color={colors.accent} />
        <Text style={styles.noticeText}>
          {sinkStatus.metroOrigin
            ? `${t(copy.desktopSink, sinkStatus.syncedCount)}${
                sinkStatus.lastSyncError ? ` (${sinkStatus.lastSyncError})` : ''
              }`
            : t(copy.logsHint)}
        </Text>
      </View>

      {/* Minimal Filter Bar */}
      <View style={styles.filterBar}>
        <MinimalDropdown
          title={t(copy.filterTitle)}
          value={filter}
          options={FILTERS.map((f) => ({ value: f.key, label: t(f.label) }))}
          onChange={setFilter}
          active={filter !== 'ALL'}
        />
        <Text style={styles.filterCount}>
          {t(copy.countBadge, filteredLogs.length)}
        </Text>
      </View>

      {feedback ? (
        <View style={styles.feedbackBar}>
          <Text style={styles.feedbackText}>{feedback}</Text>
        </View>
      ) : null}

      {/* Log List */}
      <FlatList
        style={styles.list}
        contentContainerStyle={styles.listContent}
        data={filteredLogs}
        keyExtractor={keyExtractor}
        renderItem={renderLogItem}
        initialNumToRender={16}
        maxToRenderPerBatch={12}
        windowSize={7}
        removeClippedSubviews={Platform.OS === 'android'}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyTitle}>{t(copy.noLogs)}</Text>
            <Text style={styles.emptySub}>{t(copy.noLogsHint)}</Text>
          </View>
        }
      />

      {/* Bottom Action Bar */}
      <View style={styles.bottomBar}>
        <Pressable
          style={styles.clearBtn}
          onPress={() => {
            clearDiagLogs();
            setFeedback(t(copy.cleared));
          }}
        >
          <Text style={styles.clearBtnText}>{t(copy.clear, logs.length)}</Text>
        </Pressable>
        <Pressable
          style={styles.exportBtn}
          onPress={() => void handleExport()}
        >
          <Ionicons name="share-outline" size={15} color={colors.accentText} />
          <Text style={styles.exportBtnText}>{t(copy.export)}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: COLORS.bg,
    },
    noticeBar: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      backgroundColor: COLORS.accentSoft,
      paddingHorizontal: SPACING.md,
      paddingVertical: 9,
      borderBottomWidth: 1,
      borderBottomColor: COLORS.border,
    },
    noticeText: {
      color: COLORS.textPrimary,
      fontSize: 11,
      lineHeight: 16,
      flex: 1,
    },
    filterBar: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.md,
      paddingHorizontal: SPACING.md,
      paddingVertical: SPACING.sm,
      backgroundColor: COLORS.bg,
      borderBottomWidth: 1,
      borderBottomColor: COLORS.border,
    },
    filterCount: {
      color: COLORS.textMuted,
      fontSize: 12,
      fontVariant: ['tabular-nums'],
    },
    feedbackBar: {
      backgroundColor: COLORS.greenSoft,
      paddingHorizontal: SPACING.md,
      paddingVertical: 6,
    },
    feedbackText: {
      color: COLORS.green,
      fontSize: 11,
      fontWeight: '600',
    },
    list: {
      flex: 1,
    },
    listContent: {
      padding: SPACING.md,
      gap: SPACING.sm,
      paddingBottom: 32,
    },
    emptyBox: {
      backgroundColor: COLORS.surface,
      borderRadius: RADIUS.lg,
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: SPACING.xl,
      alignItems: 'center',
      gap: 6,
    },
    emptyTitle: {
      color: COLORS.textPrimary,
      fontSize: 14,
      fontWeight: '700',
    },
    emptySub: {
      color: COLORS.textSecondary,
      fontSize: 12,
      lineHeight: 18,
      textAlign: 'center',
    },
    logCard: {
      backgroundColor: COLORS.surface,
      borderRadius: RADIUS.md,
      borderWidth: 1,
      borderColor: COLORS.border,
      padding: SPACING.md,
      gap: 6,
    },
    logHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    badge: {
      fontSize: 10,
      fontWeight: '700',
      borderWidth: 1,
      borderRadius: 4,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    timeText: {
      color: COLORS.textMuted,
      fontSize: 11,
      fontVariant: ['tabular-nums'],
    },
    msgText: {
      color: COLORS.textPrimary,
      fontSize: 12,
      lineHeight: 17,
      fontWeight: '600',
    },
    detailBox: {
      backgroundColor: COLORS.surfaceSoft,
      borderRadius: RADIUS.sm,
      padding: 8,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    detailText: {
      color: COLORS.textSecondary,
      fontSize: 10,
      lineHeight: 15,
      fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    },
    bottomBar: {
      flexDirection: 'row',
      gap: SPACING.md,
      backgroundColor: COLORS.surface,
      borderTopWidth: 1,
      borderTopColor: COLORS.border,
      paddingHorizontal: SPACING.lg,
      paddingVertical: SPACING.md,
    },
    clearBtn: {
      paddingHorizontal: 16,
      paddingVertical: 11,
      borderRadius: RADIUS.md,
      backgroundColor: COLORS.surfaceElevated,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    clearBtnText: {
      color: COLORS.textSecondary,
      fontSize: 13,
      fontWeight: '600',
    },
    exportBtn: {
      flex: 1,
      flexDirection: 'row',
      gap: 6,
      backgroundColor: COLORS.accent,
      borderRadius: RADIUS.md,
      paddingVertical: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },
    exportBtnText: {
      color: COLORS.accentText,
      fontSize: 13,
      fontWeight: '700',
    },
  });
