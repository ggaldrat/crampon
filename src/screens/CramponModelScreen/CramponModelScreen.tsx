import React from 'react';
import {ScrollView, StyleSheet, View} from 'react-native';
import {Button, ProgressBar, Text} from 'react-native-paper';
import {observer} from 'mobx-react';
import {SafeAreaView} from 'react-native-safe-area-context';

import {useTheme} from '../../hooks';
import {modelStore, devReportStore} from '../../store';
import {UI_TEXT, bestFor, formatSize, COLORS} from '../../services/commun';
import type {Theme} from '../../utils/types';

/**
 * Crampon: the Model menu, in place of PocketPal's model screen (all
 * settings hidden, 22/12/2026). Only the models of this phone's tier in the
 * rules, the first marked "Best for this phone", as on the computer.
 */
export const CramponModelScreen: React.FC = observer(() => {
  const theme = useTheme();
  const styles = createStyles(theme);
  const models = modelStore.tierPresetIds
    .map(id => modelStore.models.find(m => m.id === id))
    .filter((m): m is NonNullable<typeof m> => !!m);

  const use = async (id: string) => {
    const model = modelStore.models.find(m => m.id === id);
    if (!model) {
      return;
    }
    devReportStore.report('model_choice', {model: id, from: 'menu'});
    await modelStore.selectModel(model).catch(() => {});
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.container}>
        {models.map((model, index) => {
          const inUse = modelStore.activeModelId === model.id;
          const downloading = modelStore.isDownloading(model.id);
          return (
            <View
              key={model.id}
              style={styles.card}
              testID={`crampon-model-${index}`}>
              {index === 0 && (
                <Text style={styles.badge}>{bestFor('phone')}</Text>
              )}
              <View style={styles.row}>
                <View style={styles.texts}>
                  <Text style={styles.name} numberOfLines={1}>
                    {model.name}
                  </Text>
                  <Text style={styles.size}>
                    {model.size ? formatSize(model.size) : ''}
                  </Text>
                </View>
                {inUse ? (
                  <Text style={styles.size}>✓</Text>
                ) : model.isDownloaded ? (
                  <Button mode="outlined" onPress={() => use(model.id)}>
                    {UI_TEXT.trialSwitch}
                  </Button>
                ) : downloading ? null : (
                  <Button
                    mode="contained"
                    buttonColor={COLORS.orange}
                    textColor="#fff"
                    onPress={() => {
                      devReportStore.report('model_download', {
                        model: model.id,
                        from: 'menu',
                      });
                      modelStore.checkSpaceAndDownload(model.id);
                    }}>
                    {UI_TEXT.download}
                  </Button>
                )}
              </View>
              {downloading && (
                <ProgressBar
                  progress={(model.progress ?? 0) / 100}
                  color={COLORS.orange}
                  style={styles.progress}
                />
              )}
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
});

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    safeArea: {flex: 1, backgroundColor: theme.colors.background},
    container: {padding: 16, gap: 10},
    card: {
      backgroundColor: theme.colors.surface,
      borderRadius: 14,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.outline,
      padding: 14,
    },
    badge: {
      alignSelf: 'flex-start',
      backgroundColor: COLORS.ice,
      color: COLORS.night,
      fontSize: 11,
      fontWeight: '600',
      borderRadius: 999,
      paddingHorizontal: 8,
      paddingVertical: 2,
      marginBottom: 6,
      overflow: 'hidden',
    },
    row: {flexDirection: 'row', alignItems: 'center', gap: 12},
    texts: {flex: 1, minWidth: 0},
    name: {fontWeight: '600', fontSize: 15, color: theme.colors.onSurface},
    size: {fontSize: 12, color: theme.colors.onSurfaceVariant},
    progress: {marginTop: 10, height: 4, borderRadius: 2},
  });
