import React, {useState} from 'react';
import {Alert} from 'react-native';
import {useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import {LandingScreen} from './LandingScreen';

type LandingRouteParams = {Landing: {inviteCode?: string}};

export function LandingContainer() {
  const navigation = useNavigation();
  const route = useRoute<RouteProp<LandingRouteParams, 'Landing'>>();
  const inviteCode = route.params?.inviteCode;
  const [, setLoading] = useState(false);

  const handleStartBrewing = async (userData: {
    username: string;
    ageRange?: string;
    gender?: string;
    lookingFor?: string;
    interests: string[];
    ageAttested: boolean;
  }) => {
    setLoading(true);

    try {
      // Navigate to Terms of Service (unauthenticated signup flow); the invite
      // code rides along inside userData so Terms -> createAnonymousUser carries it.
      // @ts-ignore - navigation types
      navigation.navigate('Terms', {
        userData: {...userData, inviteCode},
      });
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to proceed');
    } finally {
      setLoading(false);
    }
  };

  const handleShowLogin = () => {
    navigation.navigate('Login' as never);
  };

  return (
    <LandingScreen
      onStartBrewing={handleStartBrewing}
      onShowLogin={handleShowLogin}
    />
  );
}

export default LandingContainer;
