import React, { useMemo, useState } from 'react';
import {
  Dimensions,
  Image,
  Modal,
  ScrollView,
  SectionList,
  StyleSheet,
  Text as RNText,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import {
  CHAT_BG_GRADIENT_PREFIX,
  CHAT_BG_IMAGE_PREFIX,
  CHAT_BG_PATTERN_PREFIX,
  CHAT_BG_TINT_PREFIX,
  chatBackgroundBrights,
  chatBackgroundImageRef,
  chatBackgroundPatterns,
  chatBackgroundTints,
  chatBgGradients,
  chatGradients,
  chatThemeGroups,
  CHAT_GRADIENT_PREFIX,
  colors,
  fonts,
  Icon,
  palette,
  patternSource,
  radius,
  readableTextOn,
  resolveChatAccent,
  spacing,
  Text,
} from '../theme';
import { MatrixBridge } from '../bridge/MatrixBridge';
import { EmojiEntry, EMOJI_CATEGORIES } from './emojiCatalog';
import { ThemePreview } from './ThemePreview';
import { useChatBackgroundImage } from './useChatBackgroundImage';
import { renderPhotoJpeg } from './photoRender';

// Chat customisation, split into three tabs — Colours (the shared accent + gradient
// themes), Emojis (the group's quick-reaction glyph), and Background (the shared
// wallpaper). Every pick APPLIES immediately: it syncs to everyone and leaves a
// notice. The screen stays open so you can keep customising; Back closes it.

type Tab = 'colours' | 'emojis' | 'background';
const TABS: { key: Tab; label: string }[] = [
  { key: 'colours', label: 'Colours' },
  { key: 'emojis', label: 'Emojis' },
  { key: 'background', label: 'Background' },
];

const COLS = 8;
const H_PAD = spacing.md;
const CELL = Math.floor((Dimensions.get('window').width - H_PAD * 2) / COLS);

function chunk<T>(arr: T[], n: number): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < arr.length; i += n) rows.push(arr.slice(i, i + n));
  return rows;
}

type Pending =
  | { kind: 'color'; value: string }
  | { kind: 'background'; value: string }
  // A freshly-picked photo, previewed from its local uri; the base64 uploads on confirm.
  | { kind: 'backgroundImage'; uri: string; base64: string };

export function CustomiseScreen({
  visible,
  bridge,
  currentEmoji,
  onSelectEmoji,
  currentColor,
  onSelectColor,
  currentBackground,
  onSelectBackground,
  onSelectBackgroundImage,
  onClose,
}: {
  visible: boolean;
  bridge: MatrixBridge;
  currentEmoji: string;
  onSelectEmoji: (emoji: string) => Promise<void>;
  currentColor: string;
  onSelectColor: (color: string) => Promise<void>;
  currentBackground: string;
  onSelectBackground: (background: string) => Promise<void>;
  // Uploads a base64 JPEG and sets it as the chat background.
  onSelectBackgroundImage: (base64: string) => Promise<void>;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>('colours');
  const [query, setQuery] = useState('');
  // A colour/background tap opens a live preview first; it only applies (syncs +
  // notice) once confirmed. Emoji still apply straight away.
  const [pending, setPending] = useState<Pending | null>(null);

  // With a query, collapse to a single filtered "Results" section (match by name or
  // the emoji itself); otherwise show every category with sticky headers. Rows hold
  // up to COLS emoji so the grid stays virtualised.
  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q) {
      const matches: EmojiEntry[] = [];
      for (const c of EMOJI_CATEGORIES) {
        for (const e of c.emojis) if (e.n.includes(q) || e.c === q) matches.push(e);
      }
      return [{ title: 'Results', data: chunk(matches, COLS) }];
    }
    return EMOJI_CATEGORIES.map((c) => ({ title: c.name, data: chunk(c.emojis, COLS) }));
  }, [query]);

  // Applying stays open (so you can keep browsing tabs); Back closes. Failures are
  // swallowed — the pick just doesn't take. Colour/background go via a preview first.
  const pickEmoji = (e: string) => void onSelectEmoji(e).catch(() => {});
  const pickColor = (c: string) => setPending({ kind: 'color', value: c });
  const pickBackground = (b: string) => setPending({ kind: 'background', value: b });

  // Pick a photo from the library, downscale + compress it, and open the preview.
  // The upload is deferred to confirm so cancelling costs nothing.
  const pickPhoto = async () => {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: 'images', quality: 1 });
    if (res.canceled || !res.assets?.[0]) return;
    try {
      const rendered = await renderPhotoJpeg(res.assets[0].uri, 1600);
      if (rendered.base64) setPending({ kind: 'backgroundImage', uri: rendered.uri, base64: rendered.base64 });
    } catch {
      /* couldn't process the image; leave the picker as-is */
    }
  };

  // The values the preview renders: the pending one overrides just its own kind; the
  // other stays at the chat's current value so the preview is realistic either way.
  const previewColor = pending?.kind === 'color' ? pending.value : currentColor;
  const previewBackground =
    pending?.kind === 'background'
      ? pending.value
      : pending?.kind === 'backgroundImage'
        ? `${CHAT_BG_IMAGE_PREFIX}${pending.uri}`
        : currentBackground;
  // Resolve any image background (the pending local photo, or the current mxc) to a
  // displayable uri for the preview + the Photo tile thumbnail.
  const previewImageUri = useChatBackgroundImage(bridge, previewBackground);
  const currentImageUri = useChatBackgroundImage(bridge, currentBackground);

  const confirmPending = async () => {
    if (!pending) return;
    try {
      if (pending.kind === 'color') await onSelectColor(pending.value);
      else if (pending.kind === 'background') await onSelectBackground(pending.value);
      else await onSelectBackgroundImage(pending.base64);
    } catch {
      /* swallow — the pick just doesn't take */
    }
    setPending(null);
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      {/* A RN Modal renders in its own native view tree, outside the app's root
          SafeAreaProvider — so a bare SafeAreaView reads zero insets on first
          open and slides under the status-bar clock (it only self-corrects on a
          later render). A nested provider seeded with initialWindowMetrics gives
          the correct insets on the very first frame. */}
      <SafeAreaProvider initialMetrics={initialWindowMetrics}>
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onClose} hitSlop={12} style={styles.headerSide}>
            {/* Match this chat's theme accent, not the app's coral UI accent. The
                stored value may be a gradient token, so resolve it to a colour. */}
            <Text variant="body" color={resolveChatAccent(currentColor)}>
              ‹ Back
            </Text>
          </TouchableOpacity>
          <Text variant="heading" style={styles.headerTitle}>
            Customise
          </Text>
          <View style={styles.headerSide} />
        </View>

        {/* Tab bar */}
        <View style={styles.tabBar}>
          {TABS.map((t) => {
            const on = t.key === tab;
            return (
              <TouchableOpacity
                key={t.key}
                onPress={() => setTab(t.key)}
                activeOpacity={0.7}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                style={[styles.tab, on && styles.tabOn]}
              >
                <Text variant="label" color={on ? colors.text.primary : colors.text.tertiary}>
                  {t.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {tab === 'emojis' && (
          <View style={styles.searchRow}>
            <Icon name="search" size={16} color={colors.text.tertiary} />
            <TextInput
              style={styles.searchInput}
              placeholder="Search emoji"
              placeholderTextColor={colors.text.tertiary}
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
              autoCapitalize="none"
              returnKeyType="search"
            />
            {query.length > 0 && (
              <TouchableOpacity onPress={() => setQuery('')} hitSlop={8} accessibilityLabel="Clear search">
                <Icon name="x" size={16} color={colors.text.tertiary} />
              </TouchableOpacity>
            )}
          </View>
        )}

        {tab === 'colours' && (
          <ColoursTab currentColor={currentColor} onPick={pickColor} />
        )}

        {tab === 'background' && (
          <BackgroundTab
            currentBackground={currentBackground}
            currentImageUri={currentImageUri}
            onPick={pickBackground}
            onPickPhoto={pickPhoto}
          />
        )}

        {tab === 'emojis' && (
          <SectionList
            sections={sections}
            keyExtractor={(_row, i) => String(i)}
            keyboardShouldPersistTaps="handled"
            stickySectionHeadersEnabled
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <Text variant="body" color={colors.text.tertiary} style={styles.empty}>
                No emoji found
              </Text>
            }
            renderSectionHeader={({ section }) => (
              <Text variant="label" color={colors.text.secondary} style={styles.sectionHeader}>
                {section.title}
              </Text>
            )}
            renderItem={({ item: row }) => (
              <View style={styles.emojiRow}>
                {row.map((e) => {
                  const selected = e.c === currentEmoji;
                  return (
                    <TouchableOpacity
                      key={e.c}
                      onPress={() => pickEmoji(e.c)}
                      activeOpacity={0.6}
                      accessibilityLabel={e.n}
                      style={[styles.emojiCell, selected && styles.emojiCellOn]}
                    >
                      <RNText style={styles.emojiGlyph}>{e.c}</RNText>
                    </TouchableOpacity>
                  );
                })}
              </View>
            )}
            initialNumToRender={12}
            windowSize={9}
            removeClippedSubviews
          />
        )}
        <ThemePreview
          visible={pending !== null}
          color={previewColor}
          background={previewBackground}
          imageUri={previewImageUri}
          onConfirm={confirmPending}
          onCancel={() => setPending(null)}
        />
      </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

// ── Colours tab: solid accent families + gradient themes ─────────────────────
function ColoursTab({
  currentColor,
  onPick,
}: {
  currentColor: string;
  onPick: (c: string) => void;
}) {
  return (
    <ScrollView contentContainerStyle={styles.tabContent} keyboardShouldPersistTaps="handled">
      {chatThemeGroups.map((group) => (
        <View key={group.name}>
          <Text variant="label" color={colors.text.tertiary} style={styles.blockLabel}>
            {group.name}
          </Text>
          <View style={styles.swatches}>
            {group.colors.map((c) => {
              const selected = c === currentColor;
              return (
                <TouchableOpacity
                  key={c}
                  onPress={() => onPick(c)}
                  activeOpacity={0.8}
                  accessibilityRole="button"
                  accessibilityLabel={`Colour ${c}`}
                  style={[styles.swatch, { backgroundColor: c }, selected && styles.swatchOn]}
                >
                  {selected && <Text style={[styles.swatchCheck, { color: readableTextOn(c) }]}>✓</Text>}
                </TouchableOpacity>
              );
            })}
          </View>
        </View>
      ))}

      <Text variant="label" color={colors.text.tertiary} style={styles.blockLabel}>
        Gradient
      </Text>
      <View style={styles.swatches}>
        {chatGradients.map((g) => {
          const value = `${CHAT_GRADIENT_PREFIX}${g.id}`;
          const selected = value === currentColor;
          return (
            <TouchableOpacity
              key={g.id}
              onPress={() => onPick(value)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={`Gradient ${g.name}`}
              style={[styles.swatch, styles.clipSwatch, selected && styles.swatchOn]}
            >
              <GradientSwatch stops={g.stops} horizontal />
              {selected && (
                <Text style={[styles.swatchCheck, { color: readableTextOn(g.stops[0]) }]}>✓</Text>
              )}
            </TouchableOpacity>
          );
        })}
      </View>
    </ScrollView>
  );
}

// ── Background tab: default, photo, solid tints, patterns, gradient backdrops ──
function BackgroundTab({
  currentBackground,
  currentImageUri,
  onPick,
  onPickPhoto,
}: {
  currentBackground: string;
  currentImageUri: string | null;
  onPick: (b: string) => void;
  onPickPhoto: () => void;
}) {
  const isDefault = !currentBackground || currentBackground === 'default';
  const isImage = !!chatBackgroundImageRef(currentBackground);
  return (
    <ScrollView contentContainerStyle={styles.tabContent} keyboardShouldPersistTaps="handled">
      <Text variant="label" color={colors.text.tertiary} style={styles.blockLabel}>
        Default
      </Text>
      <View style={styles.swatches}>
        <TouchableOpacity
          onPress={() => onPick('')}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Default background (pure black)"
          style={[styles.swatch, styles.bgSwatch, { backgroundColor: palette.black }, isDefault && styles.swatchOn]}
        >
          {isDefault && <Text style={styles.swatchCheck}>✓</Text>}
        </TouchableOpacity>
      </View>

      <Text variant="label" color={colors.text.tertiary} style={styles.blockLabel}>
        Photo
      </Text>
      <View style={styles.swatches}>
        <TouchableOpacity
          onPress={onPickPhoto}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel="Upload a photo background"
          style={[styles.swatch, styles.clipSwatch, styles.photoSwatch, styles.bgSwatch, isImage && styles.swatchOn]}
        >
          {/* Show the current photo as the tile when one is set; otherwise an
              upload affordance. Tapping always opens the picker to (re)choose. */}
          {isImage && currentImageUri ? (
            <Image source={{ uri: currentImageUri }} resizeMode="cover" style={styles.photoThumb} />
          ) : (
            <Icon name="image" size={20} color={colors.text.secondary} />
          )}
          {isImage && <Text style={styles.swatchCheck}>✓</Text>}
        </TouchableOpacity>
      </View>

      <Text variant="label" color={colors.text.tertiary} style={styles.blockLabel}>
        Solid
      </Text>
      <TintSwatches tints={chatBackgroundTints} currentBackground={currentBackground} onPick={onPick} />

      <Text variant="label" color={colors.text.tertiary} style={styles.blockLabel}>
        Bright
      </Text>
      <TintSwatches tints={chatBackgroundBrights} currentBackground={currentBackground} onPick={onPick} />

      <Text variant="label" color={colors.text.tertiary} style={styles.blockLabel}>
        Pattern
      </Text>
      <View style={styles.swatches}>
        {chatBackgroundPatterns.map((p) => {
          const value = `${CHAT_BG_PATTERN_PREFIX}${p.id}`;
          const selected = value === currentBackground;
          return (
            <TouchableOpacity
              key={p.id}
              onPress={() => onPick(value)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={`Pattern ${p.name}`}
              style={[styles.swatch, styles.clipSwatch, styles.patternSwatch, styles.bgSwatch, selected && styles.swatchOn]}
            >
              <Image source={patternSource(p.id)} resizeMode="repeat" style={styles.patternPreview} />
              {selected && <Text style={styles.swatchCheck}>✓</Text>}
            </TouchableOpacity>
          );
        })}
      </View>

      <Text variant="label" color={colors.text.tertiary} style={styles.blockLabel}>
        Gradient
      </Text>
      <View style={styles.swatches}>
        {chatBgGradients.map((g) => {
          const value = `${CHAT_BG_GRADIENT_PREFIX}${g.id}`;
          const selected = value === currentBackground;
          return (
            <TouchableOpacity
              key={g.id}
              onPress={() => onPick(value)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={`Gradient background ${g.name}`}
              style={[styles.swatch, styles.clipSwatch, styles.bgSwatch, selected && styles.swatchOn]}
            >
              <GradientSwatch stops={g.stops} />
              {selected && <Text style={styles.swatchCheck}>✓</Text>}
            </TouchableOpacity>
          );
        })}
      </View>
    </ScrollView>
  );
}

// A row of solid-fill background swatches (shared by the Solid + Bright sections).
// The tick adapts to the fill so it stays visible on pure white as well as darks.
function TintSwatches({
  tints,
  currentBackground,
  onPick,
}: {
  tints: readonly string[];
  currentBackground: string;
  onPick: (b: string) => void;
}) {
  return (
    <View style={styles.swatches}>
      {tints.map((c) => {
        const value = `${CHAT_BG_TINT_PREFIX}${c}`;
        const selected = value === currentBackground;
        return (
          <TouchableOpacity
            key={c}
            onPress={() => onPick(value)}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={`Background ${c}`}
            style={[styles.swatch, styles.bgSwatch, { backgroundColor: c }, selected && styles.swatchOn]}
          >
            {selected && <Text style={[styles.swatchCheck, { color: readableTextOn(c) }]}>✓</Text>}
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

// A gradient swatch, drawn as a real smooth gradient. Colour-theme swatches run
// left→right (horizontal); background-backdrop swatches run top→bottom, matching how
// each actually renders.
function GradientSwatch({
  stops,
  horizontal = false,
}: {
  stops: readonly [string, string, ...string[]];
  horizontal?: boolean;
}) {
  return (
    <LinearGradient
      colors={stops}
      start={{ x: 0, y: 0 }}
      end={horizontal ? { x: 1, y: 0 } : { x: 0, y: 1 }}
      style={styles.gradientBands}
    />
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.bg.primary },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.bg.divider,
  },
  headerSide: { width: 70 },
  headerTitle: { flex: 1, textAlign: 'center' },
  tabBar: {
    flexDirection: 'row',
    marginHorizontal: H_PAD,
    marginTop: spacing.sm,
    padding: 3,
    borderRadius: radius.pill,
    backgroundColor: colors.bg.secondary,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderRadius: radius.pill,
  },
  tabOn: { backgroundColor: colors.bg.elevated },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: H_PAD,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    borderRadius: radius.pill,
    backgroundColor: colors.bg.secondary,
  },
  searchInput: {
    flex: 1,
    paddingVertical: spacing.sm,
    color: colors.text.primary,
    fontSize: 16,
  },
  listContent: { paddingHorizontal: H_PAD, paddingBottom: spacing.xl },
  tabContent: { paddingHorizontal: H_PAD, paddingBottom: spacing.xl, paddingTop: spacing.xs },
  blockLabel: { marginTop: spacing.md, marginBottom: spacing.sm },
  swatches: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  swatch: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  swatchOn: { borderColor: colors.text.primary },
  swatchCheck: { color: colors.text.primary, fontSize: 18, lineHeight: 22, fontFamily: fonts.bold },
  clipSwatch: { overflow: 'hidden' },
  // Background swatches are all dark (near-black tints, dark textures/gradients) and
  // blend into the equally-dark sheet — a visible grey ring delineates each circle.
  bgSwatch: { borderColor: colors.text.tertiary },
  // Preview on pure black to match the real wallpaper (patterns now sit on black);
  // the bgSwatch border ring keeps the disc delineated against the dark sheet.
  patternSwatch: { backgroundColor: palette.black },
  patternPreview: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
    tintColor: colors.text.primary,
    opacity: 0.8,
  },
  // Photo/upload tile: a lifted base so the upload icon reads; the thumbnail (when a
  // photo is set) fills it edge-to-edge.
  photoSwatch: { backgroundColor: colors.bg.elevated },
  photoThumb: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%' },
  gradientBands: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 22,
  },
  sectionHeader: {
    backgroundColor: colors.bg.primary,
    paddingTop: spacing.md,
    paddingBottom: spacing.xs,
  },
  empty: { textAlign: 'center', paddingTop: spacing.xl },
  emojiRow: { flexDirection: 'row' },
  emojiCell: {
    width: CELL,
    height: CELL,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.sm,
  },
  emojiCellOn: { backgroundColor: colors.bg.elevated },
  emojiGlyph: { fontSize: 28, lineHeight: 34 },
});
