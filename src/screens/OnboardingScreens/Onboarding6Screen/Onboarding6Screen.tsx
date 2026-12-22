import React, {
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {Animated, Easing, View} from 'react-native';
import {observer} from 'mobx-react';
import {when} from 'mobx';
import {Button, ProgressBar, Text} from 'react-native-paper';
import DeviceInfo from 'react-native-device-info';

import {modelStore, uiStore} from '../../../store';
import {useTheme} from '../../../hooks';
import {L10nContext} from '../../../utils';
import {FALLBACK_MODELS} from '../../../store/onboarding/fallbackModels';
import {OnboardingScaffold} from '../components/OnboardingScaffold';
import {OnboardingContent} from '../components/OnboardingContent';
import {ItalicAccentTitle} from '../components/ItalicAccentTitle';
import CramponLogo from '../../../assets/crampon-logo.svg';
import {bestFor, formatSize, tagline, UI_TEXT} from '../../../services/commun';
import {DownloadErrorDialog} from '../../../components/DownloadErrorDialog';
import {createStyles} from './styles';

// Keeps the "ready" state on screen briefly so the transition into chat
// never feels like a flash, even when the model was already on disk
// (replayed onboarding) and the whole run resolves near-instantly.
const MIN_DWELL_MS = 700;

// How long to wait for the online rules fetch (itself capped at 10 s) before
// picking from the bundled rules instead.
const RULES_WAIT_MS = 12_000;

type Phase =
  | 'preparing'
  | 'choose'
  | 'downloading'
  | 'activating'
  | 'ready'
  | 'error';

// General-purpose models, fallback only: the device tier's first rule
// preset is preferred (see pickModel).
const RECOMMENDED_MODELS = FALLBACK_MODELS;

/**
 * Crampon: the model to auto-install is the first candidate of the device's
 * tier in the device rules (Crampon-hosted, see rulesUrls.ts), waiting briefly
 * for the online rules so a newer recommendation wins over the bundled one.
 * Falls back to the hardcoded general-purpose entry if no preset resolved.
 */
const pickModel = async () => {
  try {
    await when(() => modelStore.rulesSettled, {timeout: RULES_WAIT_MS});
  } catch {
    // timeout: use whatever preset list is already resolved (bundled floor)
  }
  const presetId = modelStore.tierPresetIds[0];
  const preset = modelStore.models.find(m => m.id === presetId);
  if (preset) {
    return preset;
  }
  const entry =
    RECOMMENDED_MODELS.find(m => m.recommended) ?? RECOMMENDED_MODELS[0];
  return entry ? modelStore.registerOnboardingModel(entry) : null;
};

/**
 * The only onboarding screen — no picker, no chrome, no skip button.
 * Auto-registers the recommended model, downloads it, loads it into
 * memory (`selectModel`) so chat is actually ready — not just
 * downloaded — then completes onboarding straight into chat. Blocks
 * here the whole time: `DownloadOverlay` stays hidden while onboarding
 * is in progress (see App.tsx) so this screen is the only download
 * indicator the user sees.
 */
export const Onboarding6Screen: React.FC = observer(() => {
  const theme = useTheme();
  const styles = createStyles(theme);
  const l10n = useContext(L10nContext);
  const t = l10n.onboarding;

  const [phase, setPhase] = useState<Phase>('preparing');
  const startedRef = useRef(false);
  const pickedIdRef = useRef<string | undefined>(undefined);

  const pulse = useRef(new Animated.Value(0.94)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 1.06,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(pulse, {
          toValue: 0.94,
          duration: 900,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  // Crampon (maquette v2) : on montre d'abord le modèle choisi pour le
  // téléphone, et le téléchargement ne part qu'au bouton « Download ».
  const [device, setDevice] = useState<{ram?: number; free?: number}>({});
  const prepare = useCallback(async () => {
    setPhase('preparing');
    if (!modelStore.tierPresetIds.length && !RECOMMENDED_MODELS.length) {
      uiStore.completeOnboarding({topic: null, modelId: null});
      return;
    }
    try {
      const picked = await pickModel();
      pickedIdRef.current = picked?.id;
      if (!picked) {
        throw new Error('model registration failed');
      }
      if (picked.isDownloaded) {
        await install();
        return;
      }
      // Mémoire et place libre, pour la carte ; jamais bloquant.
      const safe = (f: () => Promise<number> | number) =>
        Promise.resolve()
          .then(f)
          .catch(() => undefined);
      Promise.all([
        safe(() => DeviceInfo.getTotalMemory()),
        safe(() => DeviceInfo.getFreeDiskStorage()),
      ]).then(([ram, free]) => setDevice({ram, free}));
      setPhase('choose');
    } catch {
      setPhase('error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const install = useCallback(async () => {
    const picked = pickedIdRef.current
      ? modelStore.models.find(m => m.id === pickedIdRef.current)
      : undefined;
    try {
      if (!picked) {
        throw new Error('model registration failed');
      }
      if (!picked.isDownloaded) {
        setPhase('downloading');
        // Resolves once the native download is *queued*, not once the file
        // is on disk (Android's DownloadManager-style API returns a job id
        // immediately; iOS behaves the same way here). The real signal is
        // `model.isDownloaded` flipping via DownloadManager's onComplete
        // callback, so wait for that (or a download error) before leaving
        // this screen — otherwise onboarding completes mid-download.
        await modelStore.checkSpaceAndDownload(picked.id);
        await when(
          () =>
            !!modelStore.models.find(m => m.id === picked.id)?.isDownloaded ||
            modelStore.downloadError?.metadata?.modelId === picked.id,
        );
        if (modelStore.downloadError?.metadata?.modelId === picked.id) {
          throw new Error('model download failed');
        }
      }
      // Downloaded is not the same as ready to chat — load it into memory
      // now so the user never has to tap "Load model" themselves.
      setPhase('activating');
      await modelStore.selectModel(picked);
      setPhase('ready');
      setTimeout(() => {
        uiStore.completeOnboarding({topic: null, modelId: picked.id});
      }, MIN_DWELL_MS);
    } catch {
      setPhase('error');
    }
  }, []);

  useEffect(() => {
    if (startedRef.current) {
      return;
    }
    startedRef.current = true;
    prepare();
  }, [prepare]);

  const retry = useCallback(() => {
    modelStore.clearDownloadError();
    if (pickedIdRef.current) {
      install();
    } else {
      prepare();
    }
  }, [prepare, install]);

  const dismissToChat = useCallback(() => {
    modelStore.clearDownloadError();
    uiStore.completeOnboarding({topic: null, modelId: null});
  }, []);

  const downloadingModel = pickedIdRef.current
    ? modelStore.models.find(m => m.id === pickedIdRef.current)
    : undefined;
  const progress = downloadingModel?.progress ?? 0;

  const gb = (bytes?: number) =>
    bytes ? String(Math.round(bytes / 1e9)) : undefined;
  const deviceLine = [
    gb(device.ram) && `${gb(device.ram)} GB RAM`,
    gb(device.free) && `${gb(device.free)} GB free`,
  ]
    .filter(Boolean)
    .join(' · ');
  const name = downloadingModel?.name ?? '';
  const size = downloadingModel?.size ?? 0;

  const title =
    phase === 'choose' || phase === 'preparing'
      ? UI_TEXT.appName
      : phase === 'downloading'
        ? UI_TEXT.downloading
        : phase === 'error'
          ? UI_TEXT.appName
          : t.screen6.activatingStatus;

  const statusText =
    phase === 'downloading'
      ? `${name} · ${Math.round(progress)}%`
      : phase === 'activating'
        ? name
        : phase === 'ready'
          ? t.screen6.readyStatus
          : tagline('phone');

  return (
    <>
      <OnboardingScaffold
        step={6}
        layout="centered"
        illustration={
          <Animated.View
            style={
              phase === 'choose' ? undefined : {transform: [{scale: pulse}]}
            }>
            <CramponLogo width={84} height={84} style={styles.logo} />
          </Animated.View>
        }
        content={
          <OnboardingContent
            title={<ItalicAccentTitle title={title} align="center" />}
            body={
              <View style={styles.statusWrap}>
                <Text style={styles.status}>{statusText}</Text>
                {phase === 'choose' && downloadingModel && (
                  <>
                    <View style={styles.card} testID="onboarding-model-card">
                      <Text style={styles.badge}>{bestFor('phone')}</Text>
                      <View style={styles.cardRow}>
                        <Text style={styles.modelName}>{name}</Text>
                        <Text style={styles.modelSize}>{formatSize(size)}</Text>
                      </View>
                      {deviceLine ? (
                        <Text style={styles.deviceLine}>{deviceLine}</Text>
                      ) : null}
                    </View>
                    <Button
                      mode="contained"
                      onPress={() => install()}
                      buttonColor={theme.colors.btnPrimaryBg}
                      textColor={theme.colors.btnPrimaryText}
                      style={styles.cta}
                      testID="onboarding-download">
                      {UI_TEXT.download}
                    </Button>
                    <Text
                      style={styles.link}
                      onPress={dismissToChat}
                      testID="onboarding-other-models">
                      {UI_TEXT.otherModels}
                    </Text>
                  </>
                )}
                {phase === 'downloading' && (
                  <>
                    <ProgressBar
                      testID="onboarding-download-progress"
                      progress={progress / 100}
                      color={theme.colors.btnPrimaryBg}
                      style={styles.progressBar}
                    />
                    {size > 0 && (
                      <Text style={styles.status}>
                        {`${((size * progress) / 100 / 1e9).toFixed(1)} / ${(
                          size / 1e9
                        ).toFixed(1)} GB`}
                      </Text>
                    )}
                  </>
                )}
              </View>
            }
          />
        }
      />
      <DownloadErrorDialog
        visible={phase === 'error'}
        onDismiss={dismissToChat}
        error={modelStore.downloadError}
        model={downloadingModel}
        onTryAgain={retry}
      />
    </>
  );
});
