import React from 'react';
import { StyleSheet } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';
import { Bubble } from './ChatScreen';
import { Message } from './types';

// Feather (via the theme barrel) and the icon subpaths all pull in expo-font,
// which doesn't resolve under the Node test env; the glyphs are irrelevant here
// — we only assert wiring.
jest.mock('@expo/vector-icons', () => ({ Feather: 'Feather' }));
jest.mock('@expo/vector-icons/FontAwesome5', () => 'FontAwesome5');
jest.mock('@expo/vector-icons/MaterialCommunityIcons', () => 'MaterialCommunityIcons');

const message: Message = {
  eventId: '$e1',
  sender: '@sarah:srv',
  body: 'hello there',
  ts: 1,
  mine: false,
  status: 'sent',
};

function renderBubble(overrides: Partial<Message> = {}, props: Record<string, unknown> = {}) {
  return render(
    <Bubble
      message={{ ...message, ...overrides }}
      roomId="!r:srv"
      nameFor={(u: string) => u}
      onImagePress={jest.fn()}
      onVideoPress={jest.fn()}
      onFailedPress={jest.fn()}
      onReactionPress={jest.fn()}
      onDoubleTap={jest.fn()}
      onLongPress={jest.fn()}
      onSwipeReply={jest.fn()}
      onReplyPreviewPress={jest.fn()}
      {...props}
    />,
  );
}

describe('Bubble', () => {
  it('invokes onLongPress with a measure callback on long press', async () => {
    const onLongPress = jest.fn();
    const { getByTestId } = await renderBubble({}, { onLongPress });

    fireEvent(getByTestId('bubble-$e1'), 'longPress');
    expect(onLongPress).toHaveBeenCalledTimes(1);
    // The parent is handed a `measure` fn it can call to read the bubble's frame.
    expect(typeof onLongPress.mock.calls[0][0]).toBe('function');
  });

  // A single press must not react (double-tap timing itself is unit-tested in
  // doubleTap.test.ts; two rapid presses can't be simulated cleanly here as the
  // TouchableOpacity press animation pollutes later renders).
  it('does not react on a single bubble press', async () => {
    const onDoubleTap = jest.fn();
    const { getByTestId } = await renderBubble({}, { onDoubleTap });
    fireEvent.press(getByTestId('bubble-$e1'));
    expect(onDoubleTap).not.toHaveBeenCalled();
  });

  it('renders no reaction stickers when there are none', async () => {
    const { queryByLabelText } = await renderBubble();
    expect(queryByLabelText(/reaction/)).toBeNull();
  });

  it('renders one sticker per reactor (count shown as multiple stickers)', async () => {
    const { getAllByText } = await renderBubble({
      reactions: [{ key: '👍', count: 2, mine: true, senders: ['@a:s', '@b:s'] }],
    });
    expect(getAllByText('👍')).toHaveLength(2);
  });

  // A short (1–2 char) bubble is narrower than the collapsed time label sharing its
  // column, so the row must hug the bubble to the sender's edge — otherwise the little
  // bubble drifts off the aligned margin (mine: right, theirs: left).
  it('pins my short bubble to the right edge of its line', async () => {
    const { getByTestId } = await renderBubble({ mine: true, body: 'G' });
    const line = StyleSheet.flatten(getByTestId('bubble-line').props.style);
    expect(line.justifyContent).toBe('flex-end');
  });

  it('pins their short bubble to the left edge of its line', async () => {
    const { getByTestId } = await renderBubble({ mine: false, body: 'G' });
    const line = StyleSheet.flatten(getByTestId('bubble-line').props.style);
    expect(line.justifyContent).toBe('flex-start');
  });

  it('opens the who-reacted popup when a sticker is tapped', async () => {
    const onReactionPress = jest.fn();
    const { getByLabelText } = await renderBubble(
      { reactions: [{ key: '❤️', count: 1, mine: false, senders: ['@c:s'] }] },
      { onReactionPress },
    );
    fireEvent.press(getByLabelText('❤️ reaction'));
    expect(onReactionPress).toHaveBeenCalledTimes(1);
  });
});
