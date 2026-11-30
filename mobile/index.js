/**
 * @format
 */

import { AppRegistry } from 'react-native';
import messaging from '@react-native-firebase/messaging';
import App from './App';
import { name as appName } from './app.json';

// Register background handler for FCM
messaging().setBackgroundMessageHandler(async remoteMessage => {
  console.log('Background message received:', remoteMessage);

  // Process the notification data
  // The system will automatically display the notification
  // You can perform data processing or analytics here

  return Promise.resolve();
});

AppRegistry.registerComponent(appName, () => App);
