// Commissioner type scale. Custom fonts encode weight in the family name, so
// each variant points at a specific loaded family (don't combine with fontWeight).
// Families are loaded in App.tsx via @expo-google-fonts/commissioner + useFonts.

export const fonts = {
  regular: 'Commissioner_400Regular',
  medium: 'Commissioner_500Medium',
  semibold: 'Commissioner_600SemiBold',
  bold: 'Commissioner_700Bold',
} as const;

export const typography = {
  display: { fontFamily: fonts.bold, fontSize: 28, lineHeight: 34 }, // screen titles
  title: { fontFamily: fonts.bold, fontSize: 22, lineHeight: 28 },
  heading: { fontFamily: fonts.bold, fontSize: 18, lineHeight: 24 }, // modal / section
  body: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 22 },
  bodyStrong: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22 },
  label: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 18 }, // field labels
  meta: { fontFamily: fonts.medium, fontSize: 12, lineHeight: 16 }, // timestamps / hints
  button: { fontFamily: fonts.bold, fontSize: 16, lineHeight: 20 },
} as const;

export type TypeVariant = keyof typeof typography;
