import React from 'react';
import renderer, {act} from 'react-test-renderer';
import {IconButton, PaperProvider} from 'react-native-paper';
import RNFS from 'react-native-fs';
import {cafeLightTheme} from '../theme/cafeQuotidien';
import {MessageInput} from './MessageInput';

// Exercise the recording controls without changing the shipped feature flag.
jest.mock('../config/features', () => ({VOICE_NOTES_ENABLED: true}));

it.each(['send', 'close'])(
  'waits for an explicit %s after the recording limit',
  async action => {
    jest.useFakeTimers();
    const send = jest.fn();
    let tree!: renderer.ReactTestRenderer;
    const button = (icon: string) =>
      tree.root.findAllByType(IconButton).find(n => n.props.icon === icon);
    try {
      await act(async () => {
        tree = renderer.create(
          <PaperProvider theme={cafeLightTheme}>
            <MessageInput onSend={jest.fn()} onSendAudio={send} />
          </PaperProvider>,
        );
      });
      await act(async () => {
        await button('microphone')!.props.onPress();
      });
      expect(button('stop')).toBeDefined();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(30000);
      });
      expect(button('stop')).toBeUndefined();
      expect(button('send')).toBeDefined();
      expect(button('close')).toBeDefined();
      expect(send).not.toHaveBeenCalled();
      jest.mocked(RNFS.readFile).mockResolvedValue('YQ==');
      await act(async () => {
        await button(action)!.props.onPress();
      });
      if (action === 'send') {
        expect(send).toHaveBeenCalledWith('YQ==', 30);
        expect(send).toHaveBeenCalledTimes(1);
      } else {
        expect(send).not.toHaveBeenCalled();
      }
      expect(button('microphone')).toBeDefined();
    } finally {
      await act(async () => tree?.unmount());
      jest.useRealTimers();
    }
  },
);
