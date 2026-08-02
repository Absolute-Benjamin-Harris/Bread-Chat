import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { ThemePreview } from './ThemePreview';

// ChatBackground pulls in PNG assets; the preview wiring (confirm/cancel) is all we
// care about here. The safe-area hook needs a provider we don't mount in the test.
jest.mock('../theme/components/ChatBackground', () => ({ ChatBackground: 'ChatBackground' }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
  SafeAreaView: 'SafeAreaView',
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
  initialWindowMetrics: { insets: { top: 47, bottom: 34, left: 0, right: 0 }, frame: { x: 0, y: 0, width: 390, height: 844 } },
}));

describe('ThemePreview', () => {
  it('renders the mock chat and confirms / cancels via the footer', async () => {
    const onConfirm = jest.fn();
    const onCancel = jest.fn();
    // A gradient theme on a solid background exercises the shade-sampling + adaptive
    // text paths while rendering the mock conversation.
    const { getByText, getByTestId } = await render(
      <ThemePreview
        visible
        color="gradient:ocean"
        background="tint:#000000"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );

    expect(getByText('Preview')).toBeTruthy();

    fireEvent.press(getByTestId('preview-confirm'));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();

    fireEvent.press(getByText('Cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
