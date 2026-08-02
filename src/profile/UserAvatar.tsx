import React from 'react';
import { Image, StyleSheet, Text as RNText, View } from 'react-native';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { colors, fonts, radius, readableTextOn } from '../theme';
import { pastelForKey } from './avatar';
import { useAvatarUri } from './avatarCache';

// The one avatar used everywhere a person is shown (own profile, chat senders,
// room list, member lists). Resolves an uploaded profile photo (mxc) to pixels and
// renders it; otherwise falls back to the pastel + initial. `avatarUrl` is a Matrix
// mxc — resolution + caching live in avatarCache.
export function UserAvatar({
  bridge,
  userId,
  name,
  avatarUrl,
  size,
}: {
  bridge: MatrixBridge;
  /** Used for the deterministic pastel + as a stable fallback key. */
  userId: string;
  /** Display label; its first letter is the initial fallback. */
  name: string;
  /** Profile-avatar mxc (or null). */
  avatarUrl?: string | null;
  size: number;
}) {
  const photoUri = useAvatarUri(bridge, avatarUrl);
  const box = [styles.avatar, { width: size, height: size, borderRadius: size / 2 }];

  if (photoUri) {
    return <Image source={{ uri: photoUri }} style={box} />;
  }
  const pastel = pastelForKey(userId);
  return (
    <View style={[box, { backgroundColor: pastel }]}>
      {/* Plain RN Text at the font's natural line height — the themed Text carries the
          body variant's lineHeight (22), which clips a large initial. Centred by the
          box + textAlign; the letter is a cap (no descenders) so it sits cleanly. */}
      <RNText
        allowFontScaling={false}
        style={[styles.initial, { fontSize: Math.round(size * 0.42), color: readableTextOn(pastel) }]}
      >
        {(name || userId || '?').charAt(0).toUpperCase()}
      </RNText>
    </View>
  );
}

const styles = StyleSheet.create({
  avatar: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: colors.bg.elevated,
    borderRadius: radius.pill,
  },
  initial: { fontFamily: fonts.semibold, includeFontPadding: false, textAlign: 'center' },
});
