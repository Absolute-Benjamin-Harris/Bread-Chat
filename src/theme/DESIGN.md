# Bread Chat — Design System

The single source of truth for the app's look. **All UI reads from here.**

## The rule (mandatory)
Every screen and component MUST consume `src/theme` tokens and primitives.
**No hardcoded colours, radii, or font sizes anywhere else in the app.** If you
need a value that doesn't exist yet, add a token here rather than inlining a literal.

```ts
import { colors, spacing, radius, Text, Button, Surface, Badge, Divider } from '../theme';
```

## Identity
Warm dark — charcoal (not black) backgrounds, warm-white text, a soft **purple** brand
accent (`#966FD2`; the `accent.coral` token, evolved from the original Bread Coral),
friendly-not-neon secondary accents, soft 16–20px corners, gentle low-opacity elevation.
Calm and approachable: "something people enjoy opening every day."

## Tokens (`colors`, `typography`, `spacing`, `radius`, `elevation`)
- **colors.bg** `primary #121418` · `secondary #181C22` · `elevated #20252D` · `divider #2A3038`
- **colors.text** `primary #F6F5F3` · `secondary #B6BDC8` · `tertiary #808895` · `onAccent #121418`
- **colors.accent** `coral #966FD2` (brand accent slot; soft purple) · `coralHover` · `coralPressed` · `disabled`
- **colors.secondary** sky · mint · honey · peach · lavender (use sparingly)
- **colors.semantic** encrypted/online/success = mint · unread = sky · mention = peach ·
  sending = secondary text · sent = tertiary text · error/failed/destructive = `#FF5C5C`
- **typography**: `display title heading body bodyStrong label meta button` (Commissioner).
- **spacing**: `4 8 12 16 24 32` (`xs sm md lg xl xxl`).
- **radius**: `sm 10 · md 16 · lg 20 · pill 999`.

## Typography
Commissioner (loaded in `App.tsx` via `@expo-google-fonts/commissioner` + `useFonts`).
Custom fonts encode weight in the family, so use the `Text` `variant` prop — don't set
`fontWeight`. Render is gated until fonts load.

## Primitives
- `Text` — `variant` (type scale) + optional `color`.
- `Button` — `primary | secondary | destructive | ghost`, `busy`, `disabled` (Pressable feedback).
- `Surface` — `secondary | elevated` card with soft elevation.
- `Badge` — unread `count` pill or `dot` (default sky).
- `Divider` — hairline in the divider colour.

## Helpers (`src/theme/helpers.ts`, unit-tested)
- `withAlpha(hex, a)` — rgba for shadows/backdrops/subtle gradients.
- `messageStatusColor(status)` — sending/sent/failed → token.
