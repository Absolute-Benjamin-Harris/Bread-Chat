import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { MessageActionsOverlay } from './MessageActionsOverlay';
import { Message } from './types';

// expo-blur is a native module; the blur itself is irrelevant to the wiring here.
jest.mock('expo-blur', () => ({ BlurView: 'BlurView' }));
jest.mock('@expo/vector-icons', () => ({ Feather: 'Feather', MaterialCommunityIcons: 'MaterialCommunityIcons' }));
jest.mock('expo-image', () => ({ Image: 'Image' }));
// The media hooks resolve bytes via the bridge/AppContext; unit tests only need
// the overlay wiring, so stub them out.
jest.mock('./useMedia', () => ({ useMedia: () => null, useThumbnail: () => null }));

const message: Message = {
  eventId: '$e1',
  sender: '@sarah:srv',
  body: 'hello there',
  ts: 1,
  mine: false,
  status: 'sent',
};

const frame = { x: 20, y: 300, width: 200, height: 44 };

const QUICK = ['🍞', '❤️', '😆', '😮', '😢', '👍'];

async function setup(msg: Message = message, canEdit = false) {
  const onCopy = jest.fn();
  const onClose = jest.fn();
  const onReact = jest.fn();
  const onReactImage = jest.fn();
  const onMore = jest.fn();
  const onEdit = jest.fn();
  const onReply = jest.fn();
  const onBump = jest.fn();
  const onRemove = jest.fn();
  const onEditMessage = jest.fn();
  const utils = await render(
    <MessageActionsOverlay
      message={msg}
      roomId="!r:srv"
      frame={frame}
      quickReactions={QUICK}
      onReact={onReact}
      onReactImage={onReactImage}
      onMore={onMore}
      onEdit={onEdit}
      onCopy={onCopy}
      onReply={onReply}
      onBump={onBump}
      onRemove={onRemove}
      onEditMessage={onEditMessage}
      canEdit={canEdit}
      onClose={onClose}
    />,
  );
  return { onCopy, onClose, onReact, onReactImage, onMore, onEdit, onReply, onBump, onRemove, onEditMessage, ...utils };
}

describe('MessageActionsOverlay', () => {
  it('copies via the Copy action', async () => {
    const { onCopy, onClose, getByTestId } = await setup();
    fireEvent.press(getByTestId('action-copy'));
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled(); // parent closes after copying
  });

  it('bumps the message and then dismisses via the Bump action', async () => {
    const { onBump, onClose, getByTestId } = await setup();
    fireEvent.press(getByTestId('action-bump'));
    expect(onBump).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('removes the message and then dismisses via the Remove action', async () => {
    const { onRemove, onClose, getByTestId } = await setup();
    fireEvent.press(getByTestId('action-remove'));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('starts a reply and then dismisses via the Reply action', async () => {
    const { onReply, onClose, getByTestId } = await setup();
    fireEvent.press(getByTestId('action-reply'));
    expect(onReply).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('hides the Edit action unless canEdit is set', async () => {
    const { queryByTestId } = await setup();
    expect(queryByTestId('action-edit')).toBeNull();
  });

  it('edits the message and then dismisses via the Edit action', async () => {
    const { onEditMessage, onClose, getByTestId } = await setup(message, true);
    fireEvent.press(getByTestId('action-edit'));
    expect(onEditMessage).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('dismisses when the backdrop is tapped', async () => {
    const { onClose, getByTestId } = await setup();
    fireEvent.press(getByTestId('actions-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('offers Remove as a destructive action', async () => {
    const { getByTestId } = await setup();
    expect(getByTestId('action-remove')).toBeTruthy();
  });

  it('reports the chosen reaction and then dismisses', async () => {
    const { onReact, onClose, getByLabelText } = await setup();
    fireEvent.press(getByLabelText('React 👍'));
    expect(onReact).toHaveBeenCalledWith('👍');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders the given quick-react list', async () => {
    const { getByLabelText } = await setup();
    expect(getByLabelText('React 🍞')).toBeTruthy();
    expect(getByLabelText('React 👍')).toBeTruthy();
  });

  it('opens the quick-reaction editor from the pencil', async () => {
    const { onEdit, onReact, getByLabelText } = await setup();
    fireEvent.press(getByLabelText('Edit quick reactions'));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onReact).not.toHaveBeenCalled();
  });

  it('opens the photo-reaction prompt without reacting or closing itself', async () => {
    const { onReactImage, onReact, onClose, getByLabelText } = await setup();
    fireEvent.press(getByLabelText('React with a photo'));
    expect(onReactImage).toHaveBeenCalledTimes(1);
    expect(onReact).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled(); // the parent drives the take-vs-upload prompt
  });

  it('asks for more reactions without reacting or closing itself', async () => {
    const { onMore, onReact, onClose, getByLabelText } = await setup();
    fireEvent.press(getByLabelText('More reactions'));
    expect(onMore).toHaveBeenCalledTimes(1);
    expect(onReact).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled(); // the parent drives the overlay→picker swap
  });

  it('marks a reaction I already made as selected', async () => {
    const { getByLabelText } = await setup({
      ...message,
      reactions: [{ key: '❤️', count: 1, mine: true, senders: ['@sarah:srv'] }],
    });
    expect(getByLabelText('React ❤️').props.accessibilityState).toEqual({ selected: true });
  });

  it('echoes an image message as media, never its filename', async () => {
    // useMedia is stubbed to null here, so it falls back to the labelled
    // placeholder — but it must not render the raw filename body.
    const { getByText, queryByText } = await setup({
      ...message,
      body: 'camera-123.jpg',
      image: { width: 800, height: 600, mimetype: 'image/jpeg' },
    });
    expect(queryByText('camera-123.jpg')).toBeNull();
    expect(getByText('Image')).toBeTruthy();
  });
});
