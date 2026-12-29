import {observable, runInAction} from 'mobx';

const mockModelStore: any = observable(
  {
    models: [] as any[],
    tierPresetIds: [] as string[],
    rulesSettled: true,
    rulesFetched: true,
    launchReloadSettled: true,
    activeModelId: undefined as string | undefined,
    downloadError: null as any,
    isGenerationBusy: false,
    get activeModel() {
      return this.models.find((m: any) => m.id === this.activeModelId);
    },
    lastUsedModel: undefined as any,
    isDownloading: jest.fn(),
    checkSpaceAndDownload: jest.fn(),
    selectModel: jest.fn(),
    acquireGeneration: jest.fn(),
    deleteModel: jest.fn(),
    clearDownloadError: jest.fn(),
    clearModelLoadError: jest.fn(),
  },
  {
    isDownloading: false,
    checkSpaceAndDownload: false,
    selectModel: false,
    acquireGeneration: false,
    deleteModel: false,
    clearDownloadError: false,
    clearModelLoadError: false,
  },
);
const mockChatSessionStore: any = observable({
  activeSessionId: null as string | null,
  isGenerating: false,
});

jest.mock('../ModelStore', () => ({modelStore: mockModelStore}));
jest.mock('../ChatSessionStore', () => ({
  chatSessionStore: mockChatSessionStore,
}));
jest.mock('../UIStore', () => ({uiStore: {hasCompletedOnboarding: false}}));
// Too slow on this phone (speed check): never the target.
const mockSpeedCheckStore: any = observable({
  speeds: {} as Record<string, number[]>,
});
jest.mock('../SpeedCheckStore', () => ({speedCheckStore: mockSpeedCheckStore}));
let mockUnmetered = true;
jest.mock('../../specs/NativeModelTrialService', () => ({
  __esModule: true,
  default: {isUnmetered: () => mockUnmetered},
}));

// Required after the mocks above exist (imports are hoisted).
const {ModelUpdateStore} = require('../ModelUpdateStore');

const OLD = 'org/old/old.gguf';
const NEW = 'org/new/new.gguf';
const flush = () => new Promise(resolve => setImmediate(resolve));

const answer = (text: string) => ({
  engine: {completion: jest.fn().mockResolvedValue({text, content: text})},
  end: jest.fn(),
});

describe('ModelUpdateStore', () => {
  let downloading: boolean;

  beforeEach(() => {
    jest.clearAllMocks();
    downloading = false;
    mockUnmetered = true;
    runInAction(() => {
      mockModelStore.models = [
        {id: OLD, origin: 'preset', isDownloaded: true},
        {id: NEW, origin: 'preset', isDownloaded: false},
      ];
      mockModelStore.tierPresetIds = [NEW];
      mockModelStore.activeModelId = OLD;
      mockModelStore.downloadError = null;
      mockChatSessionStore.activeSessionId = null;
      mockSpeedCheckStore.speeds = {};
    });
    mockModelStore.isDownloading.mockImplementation(() => downloading);
    mockModelStore.checkSpaceAndDownload.mockImplementation(async () => {
      downloading = true;
    });
    mockModelStore.selectModel.mockImplementation(async (m: any) => {
      runInAction(() => {
        mockModelStore.activeModelId = m.id;
      });
    });
    mockModelStore.acquireGeneration.mockImplementation(async () =>
      answer('Salut !'),
    );
    mockModelStore.deleteModel.mockImplementation(async () => {});
    mockModelStore.clearDownloadError.mockImplementation(() => {});
    mockModelStore.clearModelLoadError.mockImplementation(() => {});
  });

  const finishDownload = () =>
    runInAction(() => {
      downloading = false;
      mockModelStore.models[1].isDownloaded = true;
    });

  it('downloads the new first preset, swaps it in, then deletes the old one', async () => {
    const store = new ModelUpdateStore();
    const done = store.run();
    await flush();
    expect(mockModelStore.checkSpaceAndDownload).toHaveBeenCalledWith(NEW);
    expect(store.pendingId).toBe(NEW);
    finishDownload();
    await done;

    expect(mockModelStore.selectModel).toHaveBeenCalledWith(
      expect.objectContaining({id: NEW}),
    );
    expect(mockModelStore.deleteModel).toHaveBeenCalledWith(
      expect.objectContaining({id: OLD}),
    );
    expect(store.pendingId).toBeNull();
    expect(store.failedIds).toEqual([]);
  });

  it('waits for Wi-Fi before downloading the new first model', async () => {
    mockUnmetered = false;
    const store = new ModelUpdateStore();
    await store.run();
    expect(mockModelStore.checkSpaceAndDownload).not.toHaveBeenCalled();
    expect(mockModelStore.selectModel).not.toHaveBeenCalled();
  });

  it('skips models too slow on this phone and models that think aloud', async () => {
    const LIGHT = 'org/light/light.gguf';
    runInAction(() => {
      mockModelStore.models.push({
        id: LIGHT,
        origin: 'preset',
        isDownloaded: true,
      });
      mockModelStore.models.push({
        id: 'org/x/x-Thinking.gguf',
        origin: 'preset',
        isDownloaded: true,
      });
      mockModelStore.tierPresetIds = ['org/x/x-Thinking.gguf', NEW, LIGHT];
      // NEW écrit trop lentement ici (3 dernières vitesses sous 5 tok/s)
      mockSpeedCheckStore.speeds = {[NEW]: [3, 3.5, 4]};
    });
    const store = new ModelUpdateStore();
    expect(store.target?.id).toBe(LIGHT);
    // already on the lighter model the speed check moved to: nothing to do
    runInAction(() => {
      mockModelStore.activeModelId = LIGHT;
    });
    expect(store.target).toBeUndefined();
    // 0.14 : NEW écrit de nouveau assez vite, il redevient la cible
    runInAction(() => {
      mockSpeedCheckStore.speeds = {[NEW]: [3, 6, 6.5]};
    });
    expect(store.target?.id).toBe(NEW);
  });

  it('waits for the conversation to close before swapping', async () => {
    runInAction(() => {
      mockModelStore.models[1].isDownloaded = true;
      mockChatSessionStore.activeSessionId = 'session-1';
    });
    const store = new ModelUpdateStore();
    const done = store.run();
    await flush();
    expect(mockModelStore.selectModel).not.toHaveBeenCalled();

    runInAction(() => {
      mockChatSessionStore.activeSessionId = null;
    });
    await done;
    expect(mockModelStore.selectModel).toHaveBeenCalled();
  });

  it('keeps the old model and never retries a model that does not answer', async () => {
    runInAction(() => {
      mockModelStore.models[1].isDownloaded = true;
    });
    mockModelStore.acquireGeneration.mockImplementation(async () =>
      answer('  '),
    );
    const store = new ModelUpdateStore();
    await store.run();

    expect(store.failedIds).toEqual([NEW]);
    expect(mockModelStore.selectModel).toHaveBeenLastCalledWith(
      expect.objectContaining({id: OLD}),
    );
    expect(mockModelStore.deleteModel).toHaveBeenCalledWith(
      expect.objectContaining({id: NEW}),
    );
    expect(mockModelStore.deleteModel).not.toHaveBeenCalledWith(
      expect.objectContaining({id: OLD}),
    );
    expect(store.target).toBeUndefined();
  });

  it('keeps both models when another load replaces the target meanwhile', async () => {
    runInAction(() => {
      mockModelStore.models[1].isDownloaded = true;
    });
    // The launch reload of the old model wins the race.
    mockModelStore.selectModel.mockImplementation(async () => {
      runInAction(() => {
        mockModelStore.activeModelId = OLD;
      });
    });
    const store = new ModelUpdateStore();
    await store.run();

    expect(store.failedIds).toEqual([]);
    expect(mockModelStore.deleteModel).not.toHaveBeenCalled();
    expect(store.target?.id).toBe(NEW);
  });

  it('gives up silently on a download error, to retry at next launch', async () => {
    const store = new ModelUpdateStore();
    const done = store.run();
    await flush();
    runInAction(() => {
      downloading = false;
      mockModelStore.downloadError = {metadata: {modelId: NEW}};
    });
    await done;

    expect(mockModelStore.clearDownloadError).toHaveBeenCalled();
    expect(store.failedIds).toEqual([]);
    expect(store.target?.id).toBe(NEW);
    expect(mockModelStore.selectModel).not.toHaveBeenCalled();
  });

  it('does nothing when switched off or already up to date', async () => {
    const store = new ModelUpdateStore();
    store.enabled = false;
    await store.run();
    store.enabled = true;
    runInAction(() => {
      mockModelStore.tierPresetIds = [OLD];
    });
    await store.run();
    expect(mockModelStore.checkSpaceAndDownload).not.toHaveBeenCalled();
  });

  it('ignores the bundled floor when the online rules could not be read', async () => {
    runInAction(() => {
      mockModelStore.rulesFetched = false;
    });
    await new ModelUpdateStore().run();
    runInAction(() => {
      mockModelStore.rulesFetched = true;
    });
    expect(mockModelStore.checkSpaceAndDownload).not.toHaveBeenCalled();
  });
});
