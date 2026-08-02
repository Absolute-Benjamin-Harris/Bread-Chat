import React from 'react';
import { StyleSheet, View } from 'react-native';
import MaskedView from '@react-native-masked-view/masked-view';
import { LinearGradient } from 'expo-linear-gradient';
import { brandGradient, colors } from '../colors';
import { Icon } from './Icon';

const GLOW_PURPLE = brandGradient[0];
const GLOW_BLUE = brandGradient[brandGradient.length - 1];

type IconName = React.ComponentProps<typeof Icon>['name'];

// An icon glyph filled with the brand purple → blue gradient and wrapped in a soft,
// glyph-shaped glow. The fill is a LinearGradient masked to the glyph. The glow is two
// copies of that same masked glyph placed behind it, each in a View carrying a coloured
// *view* shadow (purple biased top-left, blue bottom-right) — a view shadow follows the
// glyph outline and spreads freely, unlike a textShadow, which iOS clips to the glyph's
// square frame (that was the boxy cut-off). The crisp glyph on top hides the copies, so
// only their glow shows. iOS shadow-based; Android colored shadows are weaker.
export function GradientIcon({
  name,
  set = 'material',
  size,
}: {
  name: IconName;
  set?: 'feather' | 'material';
  size: number;
}) {
  const off = Math.max(1, Math.round(size * 0.06));
  const glow = { shadowOpacity: 0.85, shadowRadius: size * 0.3 };
  const box = { width: size, height: size };

  const renderGlyph = () => (
    <MaskedView
      style={box}
      maskElement={
        <View style={styles.center}>
          {/* Mask uses the glyph's alpha only — colour is irrelevant, just opaque. */}
          <Icon name={name} set={set} size={size} color={colors.text.primary} />
        </View>
      }
    >
      <LinearGradient colors={brandGradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.fill} />
    </MaskedView>
  );

  return (
    <View style={[styles.center, box]}>
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.center, glow, { shadowColor: GLOW_PURPLE, shadowOffset: { width: -off, height: -off } }]}
      >
        {renderGlyph()}
      </View>
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, styles.center, glow, { shadowColor: GLOW_BLUE, shadowOffset: { width: off, height: off } }]}
      >
        {renderGlyph()}
      </View>
      {renderGlyph()}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  fill: { flex: 1 },
});
