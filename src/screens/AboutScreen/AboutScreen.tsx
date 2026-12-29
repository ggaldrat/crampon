import React, {useContext} from 'react';
import {View, ScrollView, TouchableOpacity, Alert, Linking} from 'react-native';

import DeviceInfo from 'react-native-device-info';
import Clipboard from '@react-native-clipboard/clipboard';
import {Text, Button} from 'react-native-paper';
import {SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';
import {BuildInfo} from 'llama.rn';

import {CopyIcon, GithubIcon} from '../../assets/icons';

import {useTheme} from '../../hooks';
import {createStyles} from './styles';
import {L10nContext} from '../../utils';
import {
  CRAMPON_VERSION,
  UI_TEXT,
  formatSize,
  median,
} from '../../services/commun';
import {modelStore, speedCheckStore} from '../../store';
import {observer} from 'mobx-react';

const GithubButtonIcon = ({color}: {color: string}) => (
  <GithubIcon stroke={color} />
);

export const AboutScreen: React.FC = observer(() => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const styles = createStyles(theme, insets);
  const l10n = useContext(L10nContext);

  // Crampon : le seul endroit où le modèle choisi est nommé (22/12/2026).
  const [ram, setRam] = React.useState<number | undefined>();
  React.useEffect(() => {
    Promise.resolve()
      .then(() => DeviceInfo.getTotalMemory())
      .then(setRam)
      .catch(() => {});
  }, []);
  const model = modelStore.activeModel ?? modelStore.lastUsedModel;
  const samples = model ? (speedCheckStore.speeds[model.id] ?? []) : [];
  const modelRows: [string, string][] = [
    [
      UI_TEXT.aboutModel,
      model
        ? `${model.name}${model.size ? ` · ${formatSize(model.size)}` : ''}`
        : '—',
    ],
    [
      UI_TEXT.aboutSpeed,
      samples.length ? `${median(samples).toFixed(1)} tok/s` : '—',
    ],
    [UI_TEXT.aboutMemory, ram ? `${Math.round(ram / 1e9)} GB RAM` : '—'],
  ];

  const [appInfo, setAppInfo] = React.useState({
    version: '',
    build: '',
  });

  React.useEffect(() => {
    // Numéro commun au téléphone et au PC (crampon-commun/src/version.ts).
    const version = CRAMPON_VERSION;
    const buildNumber = DeviceInfo.getBuildNumber();
    setAppInfo({
      version,
      build: buildNumber,
    });
  }, []);

  const copyVersionToClipboard = () => {
    const versionString = `Version ${appInfo.version} (${appInfo.build})`;
    Clipboard.setString(versionString);
    Alert.alert(
      l10n.about.versionCopiedTitle,
      l10n.about.versionCopiedDescription,
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.container}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={styles.headerContent}>
              <Text variant="titleLarge" style={styles.title}>
                Crampon
              </Text>
              <Text variant="bodyMedium" style={styles.description}>
                {l10n.about.description}
              </Text>
              <View style={styles.versionContainer}>
                <TouchableOpacity
                  style={styles.versionButton}
                  onPress={copyVersionToClipboard}>
                  <Text style={styles.versionText}>
                    v{appInfo.version} ({appInfo.build})
                  </Text>
                  <CopyIcon
                    width={16}
                    height={16}
                    stroke={theme.colors.textSecondary}
                  />
                </TouchableOpacity>
              </View>
              <Text style={styles.llamaBuildText}>
                llama.cpp {BuildInfo.number} ({BuildInfo.commit.substring(0, 7)}
                )
              </Text>
            </View>
          </View>

          <View style={styles.section} testID="about-model">
            {modelRows.map(([label, value]) => (
              <View key={label} style={styles.infoRow}>
                <Text style={styles.infoLabel}>{label}</Text>
                <Text style={styles.infoValue} numberOfLines={1}>
                  {value}
                </Text>
              </View>
            ))}
          </View>

          <View style={styles.section} testID="about-reports">
            <Text variant="bodyMedium" style={styles.description}>
              {UI_TEXT.reportsNotice}
            </Text>
            <Button
              mode="text"
              onPress={() =>
                Linking.openURL('https://crampon.blandy-studio.com/')
              }
              style={styles.actionButton}>
              {UI_TEXT.updatesNotice}
            </Button>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle}>{l10n.about.openSource}</Text>
            <Text variant="bodyMedium" style={styles.description}>
              {l10n.about.basedOn}
            </Text>
            <Button
              mode="outlined"
              onPress={() =>
                Linking.openURL('https://github.com/ggaldrat/crampon')
              }
              style={styles.actionButton}
              icon={GithubButtonIcon}>
              {l10n.about.sourceButton}
            </Button>
            <Button
              mode="text"
              onPress={() =>
                Linking.openURL('https://github.com/a-ghorbani/pocketpal-ai')
              }
              style={styles.actionButton}>
              {l10n.about.pocketpalButton}
            </Button>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
});
