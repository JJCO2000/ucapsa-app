import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { BackHandler } from 'react-native';

type SettingsNavigation = {
  isAdmin: boolean;
  isTrainer: boolean;
  fromProfile: boolean;
  hasSection: boolean;
};

// Navigation only: the existing session and route guards still authorize access.
// The destination never depends on connectivity or on having a previous entry.
export function useAccountSettingsNavigation({ isAdmin, isTrainer, fromProfile, hasSection }: SettingsNavigation) {
  const returnToProfile = fromProfile && !isAdmin && !isTrainer;
  const back = useCallback(() => {
    if (hasSection && !returnToProfile) {
      router.setParams({ section: '' });
      return;
    }
    const destination = isAdmin ? '/admin-more' : isTrainer ? '/trainer-more' : returnToProfile ? '/profile' : '/home';
    router.dismissTo(destination);
  }, [hasSection, isAdmin, isTrainer, returnToProfile]);

  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => subscription.remove();
  }, [back]));

  return back;
}
