import React, {useContext} from 'react';
import {View} from 'react-native';
import {useNavigation} from '@react-navigation/native';

// Crampon : le logo Crampon, pas la tête de PocketPal (essai 12).
import CramponLogo from '../../../assets/crampon-logo.svg';
import {useTheme} from '../../../hooks';
import {L10nContext} from '../../../utils';
import {ROUTES} from '../../../utils/navigationConstants';
import {createStyles} from './styles';

const SPLASH_MIN_DWELL_MS = 600;

/**
 * Brand splash — post-hydration, pre-auto-setup. Renders the
 * 112×112 mark then transitions after `SPLASH_MIN_DWELL_MS` straight
 * into the single full-screen setup screen (no marketing carousel, no
 * topic picker, no chrome).
 */
export const SplashScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const theme = useTheme();
  const styles = createStyles(theme);
  const l10n = useContext(L10nContext);

  React.useEffect(() => {
    const t = setTimeout(() => {
      navigation.replace(ROUTES.ONBOARDING.STEP_6);
    }, SPLASH_MIN_DWELL_MS);
    return () => clearTimeout(t);
  }, [navigation]);

  return (
    <View testID="onboarding-splash" style={styles.root}>
      <CramponLogo
        width={112}
        height={112}
        accessibilityLabel={l10n.onboarding.splash.brand}
        accessibilityRole="image"
      />
    </View>
  );
};
