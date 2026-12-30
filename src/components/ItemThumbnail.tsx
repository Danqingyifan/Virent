import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getValveThumbnail, peekValveThumbnail } from '@/adapters/steam/valveCatalog';
import { isValveIconUrl } from '@/adapters/steam/valveCatalogNames';
import type { ItemDictionaryRecord } from '@/types/domain';
import { useTheme, useThemedStyles } from '@/theme/ThemeProvider';
import { RADIUS, type ThemeColors } from '@/theme/tokens';

interface ItemThumbnailProps {
  dict?: ItemDictionaryRecord;
  size?: number;
  width?: number;
  height?: number;
  borderless?: boolean;
}

export const ItemThumbnail = React.memo(function ItemThumbnail({
  dict,
  size = 44,
  width,
  height,
  borderless = false,
}: ItemThumbnailProps) {
  const { colors: COLORS } = useTheme();
  const styles = useThemedStyles(createStyles);
  const catalogId = dict?.valvePresentation?.catalogId;
  const catalogImageId = dict?.valvePresentation?.imageId;
  const cachedUri =
    catalogId !== undefined && catalogImageId !== undefined
      ? peekValveThumbnail({ catalogId, imageId: catalogImageId })
      : undefined;
  const [catalogImage, setCatalogImage] = useState<{
    catalogId: string;
    imageId: number;
    uri: string;
  } | undefined>(() =>
    cachedUri && catalogId !== undefined && catalogImageId !== undefined
      ? { catalogId, imageId: catalogImageId, uri: cachedUri }
      : undefined,
  );
  const [failedImage, setFailedImage] = useState<string>();

  useEffect(() => {
    if (catalogId === undefined || catalogImageId === undefined || cachedUri) return;
    let ignore = false;
    void getValveThumbnail({ catalogId, imageId: catalogImageId })
      .then((uri) => {
        if (uri && !ignore) {
          setCatalogImage({ catalogId, imageId: catalogImageId, uri });
        }
      })
      .catch(() => {});
    return () => {
      ignore = true;
    };
  }, [cachedUri, catalogId, catalogImageId]);

  const localImage =
    cachedUri ??
    (catalogImage?.catalogId === catalogId &&
    catalogImage?.imageId === catalogImageId
      ? catalogImage?.uri
      : undefined);
  const imageUri = catalogId
    ? localImage
    : isValveIconUrl(dict?.iconUrl)
      ? dict.iconUrl
      : undefined;

  const boxW = width ?? size;
  const boxH = height ?? size;
  const pad = borderless ? 0 : 6;
  const innerW = Math.max(16, boxW - pad);
  const innerH = Math.max(16, boxH - pad);

  return (
    <View
      style={[
        styles.frame,
        borderless && styles.frameBorderless,
        { width: boxW, height: boxH },
      ]}
    >
      {imageUri && imageUri !== failedImage ? (
        <Image
          source={{ uri: imageUri }}
          style={{ width: innerW, height: innerH }}
          resizeMode="contain"
          fadeDuration={0}
          onError={() => setFailedImage(imageUri)}
        />
      ) : (
        <Ionicons
          name="sparkles-outline"
          size={Math.round(Math.min(boxW, boxH) * 0.4)}
          color={COLORS.textMuted}
        />
      )}
    </View>
  );
});

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    frame: {
      borderRadius: RADIUS.sm,
      backgroundColor: COLORS.imageStage,
      borderWidth: 1,
      borderColor: COLORS.border,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    frameBorderless: {
      backgroundColor: 'transparent',
      borderWidth: 0,
    },
  });
