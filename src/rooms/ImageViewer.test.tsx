import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ImageViewer } from './ImageViewer';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

// GestureHandlerRootView installs the native GH module on mount, which isn't
// available under Jest; the viewer only uses it as a plain container here.
jest.mock('react-native-gesture-handler', () => {
  const { View } = require('react-native');
  return { GestureHandlerRootView: View };
});

// The Gallery (native zoom-toolkit) is stubbed to null in jest.setup, so no page
// renders and the index stays at initialIndex — enough to test the header wiring.
function renderViewer(props: Record<string, unknown> = {}) {
  return render(
    <ImageViewer
      roomId="!r:srv"
      eventIds={['a', 'b', 'c']}
      initialIndex={1}
      onSave={jest.fn().mockResolvedValue(true)}
      onClose={jest.fn()}
      {...props}
    />,
  );
}

describe('ImageViewer edit affordance', () => {
  it('shows an edit button that opens the editor on the current image', async () => {
    const onEdit = jest.fn();
    const { getByLabelText } = await renderViewer({ onEdit });

    fireEvent.press(getByLabelText('Edit photo'));
    expect(onEdit).toHaveBeenCalledWith('b'); // eventIds[initialIndex]
  });

  it('omits the edit button when no onEdit handler is given', async () => {
    const { queryByLabelText } = await renderViewer();
    expect(queryByLabelText('Edit photo')).toBeNull();
  });
});
