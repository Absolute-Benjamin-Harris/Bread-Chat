import React from 'react';
import { Image, StyleSheet, View } from 'react-native';

// A subtle, seamless dot-grid drawn as the app's background texture. Tiled with
// resizeMode="repeat" over the solid app background; wrapped in a
// pointerEvents="none" fill so it never intercepts touches. Rendered once at the
// app root, behind the (transparent) screens.
export function TextureBackground() {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Image
        source={require('../../../assets/textures/dot-grid.png')}
        resizeMode="repeat"
        style={styles.fill}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { width: '100%', height: '100%' },
});
