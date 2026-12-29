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
import {ProgressBar, Text} from 'react-native-paper';
import NativeModelTrialService from '../../../specs/NativeModelTrialService';

import {modelStore, uiStore} from '../../../store';
import {useTheme} from '../../../hooks';
import {L10nContext} from '../../../utils';
import {FALLBACK_MODELS} from '../../../store/onboarding/fallbackModels';
import {OnboardingScaffold} from '../components/OnboardingScaffold';
import {OnboardingContent} from '../components/OnboardingContent';
import {ItalicAccentTitle} from '../components/ItalicAccentTitle';
import CramponLogo from '../../../assets/crampon-logo.svg';
import {isThinkingModel, tagline, UI_TEXT} from '../../../services/commun';
import {DownloadErrorDialog} from '../../../components/DownloadErrorDialog';
import {createStyles} from './styles';

// Keeps the "ready" state on screen briefly so the transition into chat
// never feels like a flash, even when the model was already on disk
// (replayed onboarding) and the whole run resolves near-instantly.
const MIN_DWELL_MS = 700;

// How long to wait for the online rules fetch (itself capped at 10 s) before
// picking from the bundled rules instead.
const RULES_WAIT_MS = 12_000;

// How often to look for Wi-Fi while the first download waits for it.
const WIFI_POLL_MS = 3_000;

type Phase =
  | 'preparing'
  | 'wifi'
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
  // Jamais un modèle « Thinking » : son raisonnement brut s'affiche (essai 12).
  const presetId = modelStore.tierPresetIds.find(id => !isThinkingModel(id));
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
      // Crampon : aucun choix (22/12/2026), l'installation part seule.
      await install();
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
        // Wi-Fi obligatoire pour ce gros fichier (décision du 22/12/2026).
        if (NativeModelTrialService?.isUnmetered?.() === false) {
          setPhase('wifi');
          while (NativeModelTrialService?.isUnmetered?.() === false) {
            await new Promise(r => setTimeout(r, WIFI_POLL_MS));
          }
        }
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

  // Ni nom de modèle ni taille : seulement « Getting ready » (22/12/2026).
  const title = phase === 'error' ? UI_TEXT.appName : UI_TEXT.gettingReady;

  const statusText =
    phase === 'wifi'
      ? UI_TEXT.waitingWifi
      : phase === 'downloading'
        ? `${Math.round(progress)}%`
        : phase === 'ready'
          ? t.screen6.readyStatus
          : tagline('phone');

  return (
    <>
      <OnboardingScaffold
        step={6}
        layout="centered"
        illustration={
          <Animated.View style={{transform: [{scale: pulse}]}}>
            <CramponLogo width={84} height={84} style={styles.logo} />
          </Animated.View>
        }
        content={
          <OnboardingContent
            title={<ItalicAccentTitle title={title} align="center" />}
            body={
              <View style={styles.statusWrap}>
                <Text style={styles.status}>{statusText}</Text>
                {phase === 'downloading' && (
                  <>
                    <ProgressBar
                      testID="onboarding-download-progress"
                      progress={progress / 100}
                      color={theme.colors.btnPrimaryBg}
                      style={styles.progressBar}
                    />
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
