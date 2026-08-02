import React, { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Image,
  Linking,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { colors, Icon, radius, spacing, Text, withAlpha } from '../theme';
import { classifyLink, providerLabel } from './linkPreview';
import { useLinkPreview } from './useLinkPreview';

const CARD_W = Math.min(280, Math.round(Dimensions.get('window').width * 0.7));
// Never let a very tall (portrait) thumbnail dominate the screen.
const MAX_MEDIA_H = 360;

// A rich preview for a URL in a message. Auto-fetches metadata (see useLinkPreview)
// and shows a thumbnail + title + source card. Tapping ALWAYS opens the link in the
// browser or its native app (YouTube/TikTok/Instagram deep-link there) — playing video
// inside the chat proved awkward, so we hand off to the platform that does it best.
export function LinkPreviewCard({
  url,
  accent,
  embedded = false,
  fullWidth = false,
}: {
  url: string;
  accent: string;
  // When the message is nothing but this link, the card IS the bubble: the parent row
  // owns tap (open) + long-press (actions), so render a plain View rather than our own
  // Pressable (which would swallow the long-press) and drop the top margin that would
  // otherwise separate it from a bubble above.
  embedded?: boolean;
  // Stretch to the parent's width instead of the fixed chat-bubble CARD_W (used by the
  // share picker, where the card should fill the preview). The thumbnail then sizes by
  // aspect ratio rather than a fixed width, capped at MAX_MEDIA_H for tall images.
  fullWidth?: boolean;
}) {
  const link = useMemo(() => classifyLink(url), [url]);
  const { meta, loading } = useLinkPreview(link);
  const [imgFailed, setImgFailed] = useState(false);

  const mediaW = CARD_W;
  const mediaH = Math.min(Math.round(mediaW / link.aspect), MAX_MEDIA_H);
  const mediaStyle = fullWidth
    ? { width: '100%' as const, aspectRatio: link.aspect, maxHeight: MAX_MEDIA_H }
    : { width: mediaW, height: mediaH };
  const widthStyle = fullWidth ? styles.fullWidth : { width: CARD_W };
  const image = imgFailed ? undefined : meta?.image;
  const source = meta?.siteName || providerLabel(link);

  const body = (
    <>
      {image ? (
        <View style={mediaStyle}>
          <Image
            source={{ uri: image }}
            style={styles.thumb}
            resizeMode="cover"
            onError={() => setImgFailed(true)}
          />
          {link.isVideo && (
            <View style={[styles.center, StyleSheet.absoluteFill]}>
              <View style={styles.playDisc}>
                <Icon name="play" size={26} color="#FFFFFF" filled />
              </View>
            </View>
          )}
        </View>
      ) : loading ? (
        <View style={[styles.center, styles.thumbFallback]}>
          <ActivityIndicator color={colors.text.tertiary} />
        </View>
      ) : null}

      <View style={styles.body}>
        <Text variant="meta" color={accent} numberOfLines={1} style={styles.source}>
          {source}
        </Text>
        <Text variant="label" color={colors.text.primary} numberOfLines={2}>
          {meta?.title ?? url}
        </Text>
        {!!meta?.description && (
          <Text variant="meta" color={colors.text.secondary} numberOfLines={2} style={styles.desc}>
            {meta.description}
          </Text>
        )}
      </View>
    </>
  );

  if (embedded) {
    return <View style={[styles.card, styles.cardEmbedded, widthStyle]}>{body}</View>;
  }

  return (
    <Pressable
      style={[styles.card, widthStyle]}
      onPress={() => Linking.openURL(url).catch(() => {})}
      accessibilityRole="link"
      accessibilityLabel={`${source}: ${meta?.title ?? url}`}
    >
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: spacing.xs,
    borderRadius: radius.md,
    overflow: 'hidden',
    backgroundColor: colors.bg.secondary,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.bg.divider,
  },
  // Embedded (link-only) — the card is the bubble, so no separating top margin.
  cardEmbedded: {
    marginTop: 0,
  },
  fullWidth: { width: '100%' },
  thumb: { width: '100%', height: '100%', backgroundColor: colors.bg.elevated },
  thumbFallback: { width: '100%', height: 120, backgroundColor: colors.bg.elevated },
  center: { alignItems: 'center', justifyContent: 'center' },
  playDisc: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: withAlpha('#000000', 0.55),
  },
  body: { padding: spacing.sm, gap: 2 },
  source: { textTransform: 'uppercase', letterSpacing: 0.4 },
  desc: { marginTop: 2 },
});
