import {Platform} from 'react-native';

/**
 * What a KeyboardAvoidingView should do on this device.
 *
 * iOS never resizes the app for the keyboard, so the view pads itself.
 * Android used to resize the window (`adjustResize` in the manifest), so the
 * view had nothing to do. From Android 15 (API 35), an app that targets API 35
 * or later is drawn edge to edge and the window is NOT resized any more: the
 * keyboard simply covers whatever is at the bottom (the chat box, found on a
 * Pixel 9a on 2026-12-23). There the view has to pad itself as on iOS; on
 * older Android it must still do nothing, or the content moves twice.
 */
export const KEYBOARD_BEHAVIOR: 'padding' | undefined =
  Platform.OS === 'ios' || (Platform.OS === 'android' && Number(Platform.Version) >= 35) ? 'padding' : undefined;
