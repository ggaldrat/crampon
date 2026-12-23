import {runInAction} from 'mobx';

jest.mock('../ModelStore', () => {
  const {observable: obs} = jest.requireActual('mobx');
  return {
    modelStore: obs(
      {
        launchReloadSettled: false,
        activeModel: undefined as any,
        lastUsedModel: undefined as any,
        tierPresetIds: [] as string[],
        models: [] as any[],
        selectModel: jest.fn(async () => {}),
        checkSpaceAndDownload: jest.fn(async () => {}),
        downloadError: null as any,
      },
      {selectModel: false, checkSpaceAndDownload: false},
    ),
  };
});
const mockModels = jest.requireMock('../ModelStore').modelStore;
const mockReport = jest.fn();
jest.mock('../DevReportStore', () => ({
  devReportStore: {report: (...a: unknown[]) => mockReport(...a)},
}));
jest.mock('../../specs/NativeModelTrialService', () => ({
  __esModule: true,
  default: {isUnmetered: () => true},
}));

import {SpeedCheckStore} from '../SpeedCheckStore';

const THINKING =
  'lmstudio-community/LFM2.5-1.2B-Thinking-GGUF/LFM2.5-1.2B-Thinking-Q4_K_M.gguf';
const SMOL =
  'bartowski/HuggingFaceTB_SmolLM3-3B-GGUF/HuggingFaceTB_SmolLM3-3B-Q4_0.gguf';
const QWEN = 'Qwen/Qwen3-1.7B-GGUF/Qwen3-1.7B-Q4_K_M.gguf';
const BIG = 'big/Big-4B-GGUF/Big-4B-Q4_K_M.gguf';
const model = (id: string, size: number, isDownloaded = true) => ({
  id,
  size,
  isDownloaded,
});

describe('SpeedCheckStore (essai 12)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    runInAction(() => {
      mockModels.launchReloadSettled = false;
      mockModels.activeModel = undefined;
      mockModels.lastUsedModel = undefined;
      mockModels.tierPresetIds = [THINKING, BIG, QWEN, SMOL];
      mockModels.models = [
        model(THINKING, 800),
        model(BIG, 2500),
        model(QWEN, 1100),
        model(SMOL, 1800),
      ];
    });
  });

  it('ne propose jamais un modèle « Thinking » comme repli', () => {
    const s = new SpeedCheckStore();
    expect(s.lighterThan(BIG)?.id).toBe(QWEN);
    // SmolLM3 hors liste : le premier plus léger qui ne raisonne pas.
    runInAction(() => {
      mockModels.tierPresetIds = [THINKING, QWEN];
    });
    expect(s.lighterThan(SMOL)?.id).toBe(QWEN);
    runInAction(() => {
      mockModels.tierPresetIds = [THINKING];
    });
    expect(s.lighterThan(SMOL)).toBeUndefined();
  });

  it('SmolLM3 à 5,5 tok/s reste en place (seuil 5)', () => {
    const s = new SpeedCheckStore();
    for (const v of [5.35, 5.47, 5.77]) {
      s.record(SMOL, v, 60);
    }
    expect(s.pending).toBeNull();
    expect(mockReport).not.toHaveBeenCalledWith(
      'speed_slow',
      expect.anything(),
    );
  });

  it('note la vitesse même d’un modèle déjà jugé lent', () => {
    const s = new SpeedCheckStore();
    s.offered = [SMOL];
    s.record(SMOL, 5.5, 60);
    expect(s.speeds[SMOL]).toEqual([5.5]);
  });

  it('revient au modèle quitté quand le téléphone est sur un « Thinking »', async () => {
    const s = new SpeedCheckStore();
    s.offered = [SMOL];
    runInAction(() => {
      mockModels.activeModel = mockModels.models[0];
    });
    await s.restoreFromThinking();
    expect(mockModels.selectModel).toHaveBeenCalledWith(
      expect.objectContaining({id: SMOL}),
    );
    expect(mockReport).toHaveBeenCalledWith('speed_restore', {
      from: THINKING,
      model: SMOL,
    });
  });

  it('télécharge un modèle qui répond directement si rien d’autre n’est là', async () => {
    const s = new SpeedCheckStore();
    runInAction(() => {
      mockModels.models = [model(THINKING, 800), model(QWEN, 1100, false)];
      mockModels.tierPresetIds = [THINKING, QWEN];
      mockModels.activeModel = mockModels.models[0];
    });
    await s.restoreFromThinking();
    expect(mockModels.checkSpaceAndDownload).toHaveBeenCalledWith(QWEN);
    expect(mockReport).toHaveBeenCalledWith('speed_restore', {
      from: THINKING,
      model: QWEN,
    }); // Une fois téléchargé, il devient le modèle actif.
    runInAction(() => {
      mockModels.models[1].isDownloaded = true;
    });
    await new Promise(r => setTimeout(r, 0));
    expect(mockModels.selectModel).toHaveBeenCalledWith(
      expect.objectContaining({id: QWEN}),
    );
  });

  it('ne change rien sur un modèle qui répond directement', async () => {
    const s = new SpeedCheckStore();
    runInAction(() => {
      mockModels.activeModel = mockModels.models[3];
    });
    await s.restoreFromThinking();
    expect(mockModels.selectModel).not.toHaveBeenCalled();
  });
});
