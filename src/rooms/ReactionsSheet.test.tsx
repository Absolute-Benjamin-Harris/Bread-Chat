import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ReactionsSheet, reactorRows, ALL_REACTIONS } from './ReactionsSheet';
import { Message } from './types';
import { MatrixBridge } from '../bridge/MatrixBridge';

jest.mock('@expo/vector-icons', () => ({ Feather: 'Feather' }));

const message: Message = {
  eventId: '$e1',
  sender: '@sarah:srv',
  body: 'hello there',
  ts: 1,
  mine: false,
  status: 'sent',
  reactions: [
    { key: '👍', count: 2, mine: true, senders: ['@amy:srv', '@ben:srv'] },
    { key: '❤️', count: 1, mine: false, senders: ['@cal:srv'] },
  ],
};

const nameFor = (u: string) => u.slice(1).split(':')[0]; // '@amy:srv' -> 'amy'
// No avatars in these fixtures → UserAvatar falls back to the initial (and never calls
// the bridge, since useAvatarUri short-circuits on a null mxc).
const avatarFor = () => null;
const bridge = { call: jest.fn(), on: jest.fn(() => () => {}) } as unknown as MatrixBridge;

const renderSheet = (props: Partial<React.ComponentProps<typeof ReactionsSheet>> = {}) =>
  render(
    <ReactionsSheet
      message={message}
      nameFor={nameFor}
      avatarFor={avatarFor}
      bridge={bridge}
      onClose={jest.fn()}
      {...props}
    />,
  );

describe('ReactionsSheet', () => {
  it('lists everyone under the All tab by default', async () => {
    const { getByText } = await renderSheet();
    expect(getByText('All 3')).toBeTruthy();
    expect(getByText('amy')).toBeTruthy();
    expect(getByText('ben')).toBeTruthy();
    expect(getByText('cal')).toBeTruthy();
  });

  it('resolves each reactor’s avatar via avatarFor', async () => {
    const spy = jest.fn(() => null);
    await renderSheet({ avatarFor: spy });
    // One lookup per reactor row shown under "All".
    expect(spy).toHaveBeenCalledWith('@amy:srv');
    expect(spy).toHaveBeenCalledWith('@ben:srv');
    expect(spy).toHaveBeenCalledWith('@cal:srv');
  });

  it('derives the reactor rows per selected tab', () => {
    const reactions = message.reactions!;
    // "All" lists everyone, each tagged with the emoji they used.
    expect(reactorRows(reactions, ALL_REACTIONS)).toEqual([
      { userId: '@amy:srv', key: '👍' },
      { userId: '@ben:srv', key: '👍' },
      { userId: '@cal:srv', key: '❤️' },
    ]);
    // A specific emoji lists only its senders.
    expect(reactorRows(reactions, '❤️')).toEqual([{ userId: '@cal:srv', key: '❤️' }]);
    expect(reactorRows(reactions, '🙈')).toEqual([]); // unknown key → empty
  });

  it('omits image reactions (they have their own cutout viewer)', async () => {
    // An mxc-keyed image reaction shouldn't count toward the tally or render its
    // raw url as a tab — only the emoji reactions belong in this sheet.
    const withImage: Message = {
      ...message,
      reactions: [
        ...message.reactions!,
        { key: 'mxc://srv/pic', count: 1, mine: false, senders: ['@dan:srv'], image: true },
      ],
    };
    const { getByText, queryByText } = await renderSheet({ message: withImage });
    expect(getByText('All 3')).toBeTruthy(); // still 3, the image reaction is excluded
    expect(queryByText('dan')).toBeNull();
    expect(queryByText(/mxc:/)).toBeNull();
  });

  it('closes when the backdrop is tapped', async () => {
    const onClose = jest.fn();
    const { getByTestId } = await renderSheet({ onClose });
    fireEvent.press(getByTestId('reactions-backdrop'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
