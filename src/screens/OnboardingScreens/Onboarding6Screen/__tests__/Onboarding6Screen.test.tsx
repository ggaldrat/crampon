import React from 'react';
import {runInAction} from 'mobx';

import {fireEvent, render, waitFor} from '../../../../../jest/test-utils';

import {L10nContext} from '../../../../utils';
import {l10n} from '../../../../locales';
import {uiStore, modelStore} from '../../../../store';
import {FALLBACK_MODELS} from '../../../../store/onboarding/fallbackModels';
import type {Model} from '../../../../utils/types';

import {Onboarding6Screen} from '../Onboarding6Screen';

jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({
    navigate: jest.fn(),
    goBack: jest.fn(),
    canGoBack: () => true,
  }),
}));

const renderScreen = () =>
  render(
    <L10nContext.Provider value={l10n.en}>
      <Onboarding6Screen />
    </L10nContext.Provider>,
  );

// Crampon (maquette v2) : la carte du modèle choisi s'affiche d'abord, le
// téléchargement part au bouton « Download ».
const renderAndDownload = async () => {
  const utils = renderScreen();
  const button = await waitFor(() => utils.getByTestId('onboarding-download'));
  fireEvent.press(button);
  return utils;
};

describe('Onboarding6Screen (modèle choisi, puis téléchargement au bouton)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    runInAction(() => {
      // There is no topic picker; selectedTopic stays null for the life
      // of the app. The screen always resolves the `else` tier list
      // (PAL_PIP's `.models`) regardless of this value.
      uiStore.onboardingState = {
        selectedTopic: null,
        selectedModelId: null,
      };
      modelStore.models = [] as Model[];
      modelStore.tierPresetIds = [];
      modelStore.rulesSettled = true;
    });

    // registerOnboardingModel materialises the picked entry into
    // modelStore.models (mirrors addHFModel's real side effect), so the
    // screen's `when(() => model.isDownloaded)` wait has something to
    // observe.
    (modelStore.registerOnboardingModel as jest.Mock).mockImplementation(
      async (entry: {
        repo: string;
        filename: string;
        displayName: string;
        sizeBytes: number;
        params: number;
      }) => {
        const model = {
          id: `${entry.repo}/${entry.filename}`,
          name: entry.displayName,
          size: entry.sizeBytes,
          params: entry.params,
          origin: 'HF',
          isDownloaded: false,
          progress: 0,
        } as unknown as Model;
        runInAction(() => {
          modelStore.models.push(model);
        });
        return model;
      },
    );

    // Real startDownload resolves once the native download is *queued*,
    // not once the file is on disk — mirror that by flipping
    // isDownloaded asynchronously (next microtask), same as
    // DownloadManager's onComplete callback would.
    (modelStore.checkSpaceAndDownload as jest.Mock).mockImplementation(
      async (modelId: string) => {
        queueMicrotask(() => {
          runInAction(() => {
            const model = modelStore.models.find(m => m.id === modelId);
            if (model) {
              model.isDownloaded = true;
              model.progress = 100;
            }
          });
        });
      },
    );
  });

  it('shows the chosen model and waits for the Download tap', async () => {
    const recommended = FALLBACK_MODELS.find(m => m.recommended)!;

    const {getByTestId, getByText} = renderScreen();

    await waitFor(() => {
      expect(getByTestId('onboarding-model-card')).toBeTruthy();
    });
    expect(getByText('Best for this phone')).toBeTruthy();
    expect(getByText(recommended.displayName)).toBeTruthy();
    expect(modelStore.checkSpaceAndDownload).not.toHaveBeenCalled();
  });

  it('registers the recommended fallback entry and downloads it on tap', async () => {
    const recommended = FALLBACK_MODELS.find(m => m.recommended)!;

    await renderAndDownload();

    await waitFor(() => {
      expect(modelStore.registerOnboardingModel).toHaveBeenCalledWith(
        recommended,
      );
      expect(modelStore.checkSpaceAndDownload).toHaveBeenCalled();
    });
  });

  it("installs the device tier's first rule preset instead of the hardcoded entry when one resolved", async () => {
    const preset = {
      id: 'LiquidAI/LFM2.5-2.6B-GGUF/LFM2.5-2.6B-Q4_K_M.gguf',
      name: 'LFM2.5 2.6B',
      origin: 'HF',
      isRulePreset: true,
      isDownloaded: false,
      progress: 0,
    } as unknown as Model;
    runInAction(() => {
      modelStore.models.push(preset);
      modelStore.tierPresetIds = [preset.id, 'other/repo/file.gguf'];
    });

    await renderAndDownload();

    await waitFor(() => {
      expect(uiStore.completeOnboarding).toHaveBeenCalledWith({
        topic: null,
        modelId: preset.id,
      });
    });
    expect(modelStore.registerOnboardingModel).not.toHaveBeenCalled();
    expect(modelStore.checkSpaceAndDownload).toHaveBeenCalledWith(preset.id);
  });

  it('loads the model into memory (selectModel) before completing onboarding, not just downloads it', async () => {
    await renderAndDownload();

    await waitFor(() => {
      expect(uiStore.completeOnboarding).toHaveBeenCalled();
    });
    const [args] = (uiStore.completeOnboarding as jest.Mock).mock.calls[0];
    expect(args.modelId).toEqual(expect.any(String));
    const model = modelStore.models.find(m => m.id === args.modelId);
    expect(model?.isDownloaded).toBe(true);
    expect(modelStore.selectModel).toHaveBeenCalledTimes(1);
    const [selected] = (modelStore.selectModel as jest.Mock).mock.calls[0];
    expect(selected.id).toBe(args.modelId);
  });

  it('shows the error dialog on an immediate start failure and retries on tap', async () => {
    (modelStore.checkSpaceAndDownload as jest.Mock).mockRejectedValueOnce(
      new Error('network down'),
    );

    const {getByText} = await renderAndDownload();

    await waitFor(() => {
      expect(modelStore.checkSpaceAndDownload).toHaveBeenCalledTimes(1);
    });
    // DownloadErrorDialog renders a Try Again action once visible=true.
    await waitFor(() => {
      expect(
        getByText(l10n.en.components.downloadErrorDialog.tryAgain),
      ).toBeTruthy();
    });

    fireEvent.press(getByText(l10n.en.components.downloadErrorDialog.tryAgain));

    await waitFor(() => {
      expect(modelStore.checkSpaceAndDownload).toHaveBeenCalledTimes(2);
      expect(uiStore.completeOnboarding).toHaveBeenCalled();
    });
  });

  it('shows the error dialog when the background download fails after starting', async () => {
    (modelStore.checkSpaceAndDownload as jest.Mock).mockImplementationOnce(
      async (modelId: string) => {
        queueMicrotask(() => {
          runInAction(() => {
            modelStore.downloadError = {
              code: 'network',
              message: 'connection lost',
              context: 'download',
              recoverable: true,
              metadata: {modelId},
            } as any;
          });
        });
      },
    );

    const {getByText} = await renderAndDownload();

    await waitFor(() => {
      expect(
        getByText(l10n.en.components.downloadErrorDialog.tryAgain),
      ).toBeTruthy();
    });
    expect(uiStore.completeOnboarding).not.toHaveBeenCalled();
  });
});
