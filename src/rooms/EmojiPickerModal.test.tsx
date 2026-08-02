import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { EmojiPickerModal, emojiMatches } from './EmojiPickerModal';

jest.mock('@expo/vector-icons', () => ({ Feather: 'Feather' }));

describe('emojiMatches', () => {
  it('is empty for a blank query (caller shows the full catalogue)', () => {
    expect(emojiMatches('')).toEqual([]);
    expect(emojiMatches('   ')).toEqual([]);
  });

  it('matches by name substring, case-insensitively', () => {
    const glyphs = emojiMatches('THUMBS').map((e) => e.c);
    expect(glyphs).toContain('👍');
    expect(glyphs).toContain('👎');
    expect(glyphs).not.toContain('😀');
  });

  it('matches the glyph itself', () => {
    expect(emojiMatches('🍞').map((e) => e.c)).toContain('🍞');
  });
});

describe('EmojiPickerModal', () => {
  it('picks an emoji: reports its glyph and closes', async () => {
    const onPick = jest.fn();
    const onClose = jest.fn();
    const { getByLabelText } = await render(
      <EmojiPickerModal visible onPick={onPick} onClose={onClose} />,
    );
    fireEvent.press(getByLabelText('grinning face'));
    expect(onPick).toHaveBeenCalledWith('😀');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('marks emoji I have already reacted with as selected', async () => {
    // Use first-category glyphs so they're in the grid's initial render window.
    const { getByLabelText } = await render(
      <EmojiPickerModal visible selected={['😀']} onPick={jest.fn()} onClose={jest.fn()} />,
    );
    expect(getByLabelText('grinning face').props.accessibilityState).toEqual({ selected: true });
    expect(getByLabelText('grinning face with big eyes').props.accessibilityState).toEqual({
      selected: false,
    });
  });
});
