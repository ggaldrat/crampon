import {UIStore, uiStore} from '../UIStore';
import {l10n, supportedLanguages} from '../../locales';

jest.mock('react-native/Libraries/Utilities/Appearance', () => {
  const listeners: Array<(p: {colorScheme: string}) => void> = [];
  return {
    listeners,
    getColorScheme: jest.fn(() => 'light'),
    addChangeListener: jest.fn((cb: (p: {colorScheme: string}) => void) => {
      listeners.push(cb);
      return {remove: jest.fn()};
    }),
  };
});
const mockAppearanceListeners: Array<(p: {colorScheme: string}) => void> =
  jest.requireMock('react-native/Libraries/Utilities/Appearance').listeners;

describe('UIStore', () => {
  beforeEach(() => {
    uiStore.setColorScheme('light');
    uiStore.setAutoNavigateToChat(true);
    uiStore.setDisplayMemUsage(false);
    uiStore.setValue('modelsScreen', 'filters', []);
    uiStore.setLanguage('en');
  });

  it('should initialize with default values', () => {
    expect(uiStore.pageStates).toEqual({
      modelsScreen: {
        filters: [],
        expandedGroups: {
          [UIStore.GROUP_KEYS.READY_TO_USE]: true,
        },
      },
    });
    expect(uiStore.autoNavigatetoChat).toBe(true);
    expect(uiStore.colorScheme).toBe('light');
    expect(uiStore.displayMemUsage).toBe(false);
  });

  it('Crampon : suit le thème du téléphone quand il change', () => {
    mockAppearanceListeners.forEach(cb => cb({colorScheme: 'dark'}));
    expect(uiStore.colorScheme).toBe('dark');
    mockAppearanceListeners.forEach(cb => cb({colorScheme: 'light'}));
    expect(uiStore.colorScheme).toBe('light');
  });

  it('should set color scheme', () => {
    uiStore.setColorScheme('dark');
    expect(uiStore.colorScheme).toBe('dark');
  });

  it('should set auto navigate to chat', () => {
    uiStore.setAutoNavigateToChat(false);
    expect(uiStore.autoNavigatetoChat).toBe(false);
  });

  it('should set display memory usage', () => {
    uiStore.setDisplayMemUsage(true);
    expect(uiStore.displayMemUsage).toBe(true);
  });

  it('should set page state value correctly', () => {
    uiStore.setValue('modelsScreen', 'filters', ['ungrouped']);
    expect(uiStore.pageStates.modelsScreen.filters).toEqual(['ungrouped']);
  });

  it('should handle invalid page in setValue', () => {
    const consoleSpy = jest.spyOn(console, 'error').mockImplementation();
    // @ts-ignore - Testing invalid input
    uiStore.setValue('invalidPage', 'someKey', 'someValue');
    expect(consoleSpy).toHaveBeenCalledWith(
      "Page 'invalidPage' does not exist in pageStates",
    );
    consoleSpy.mockRestore();
  });

  describe('language', () => {
    it('should default to en', () => {
      expect(uiStore.language).toBe('en');
    });

    it('Crampon : reste en anglais même si une autre langue est enregistrée', () => {
      uiStore.setLanguage('ja');
      expect(uiStore.language).toBe('en');
    });

    it('should fall back to en for unknown language', () => {
      // Simulate a persisted language value that is no longer supported
      // @ts-ignore - Testing invalid input
      uiStore._language = 'xx';
      expect(uiStore.language).toBe('en');
    });

    it('Crampon : les textes restent en anglais', () => {
      uiStore.setLanguage('ja');
      expect(uiStore.l10n).toBe(l10n.en);
    });

    it('should return en translations when language is en', () => {
      uiStore.setLanguage('en');
      expect(uiStore.l10n).toBe(l10n.en);
    });

    it('should return en translations when language is unknown (fallback)', () => {
      // @ts-ignore - Testing invalid input
      uiStore._language = 'xx';
      expect(uiStore.l10n).toBe(l10n.en);
    });

    it('supportedLanguages getter returns from locales registry', () => {
      expect(uiStore.supportedLanguages).toBe(supportedLanguages);
    });
  });

  describe('onboarding', () => {
    beforeEach(() => {
      uiStore.resetOnboarding();
    });

    it('defaults hasCompletedOnboarding=false on a fresh store', () => {
      expect(uiStore.hasCompletedOnboarding).toBe(false);
      expect(uiStore.onboardingTopicsSnapshot).toEqual([]);
      expect(uiStore.onboardingState).toEqual({
        selectedTopic: null,
        selectedModelId: null,
      });
    });

    it('setOnboardingTopic overwrites the single selection', () => {
      uiStore.setOnboardingTopic('smartchat');
      expect(uiStore.onboardingState.selectedTopic).toBe('smartchat');
      uiStore.setOnboardingTopic('coding');
      expect(uiStore.onboardingState.selectedTopic).toBe('coding');
      uiStore.setOnboardingTopic(null);
      expect(uiStore.onboardingState.selectedTopic).toBeNull();
    });

    it('setOnboardingModelId writes the picked id (or null)', () => {
      uiStore.setOnboardingModelId('model-a');
      expect(uiStore.onboardingState.selectedModelId).toBe('model-a');
      uiStore.setOnboardingModelId(null);
      expect(uiStore.onboardingState.selectedModelId).toBeNull();
    });

    it('completeOnboarding flips the flag, derives snapshot, resets state', () => {
      uiStore.setOnboardingTopic('coding');
      uiStore.setOnboardingModelId('model-a');
      uiStore.completeOnboarding({
        topic: 'coding',
        modelId: 'model-a',
      });
      expect(uiStore.hasCompletedOnboarding).toBe(true);
      expect(uiStore.onboardingTopicsSnapshot).toEqual(['coding']);
      expect(uiStore.onboardingState).toEqual({
        selectedTopic: null,
        selectedModelId: null,
      });
    });

    it('completeOnboarding with null topic writes an empty snapshot (Skip / else path)', () => {
      uiStore.completeOnboarding({topic: null, modelId: null});
      expect(uiStore.hasCompletedOnboarding).toBe(true);
      expect(uiStore.onboardingTopicsSnapshot).toEqual([]);
    });

    it('resetOnboarding returns to the clean state', () => {
      uiStore.completeOnboarding({topic: 'smartchat', modelId: 'm'});
      uiStore.resetOnboarding();
      expect(uiStore.hasCompletedOnboarding).toBe(false);
      expect(uiStore.onboardingTopicsSnapshot).toEqual([]);
      expect(uiStore.onboardingState).toEqual({
        selectedTopic: null,
        selectedModelId: null,
      });
    });

    it('replayOnboarding re-enters the flow but keeps the topic snapshot', () => {
      uiStore.completeOnboarding({topic: 'coding', modelId: 'm'});
      uiStore.replayOnboarding();
      expect(uiStore.hasCompletedOnboarding).toBe(false);
      // Snapshot from prior completion survives so a Skip mid-replay
      // doesn't wipe the user's existing topic preference.
      expect(uiStore.onboardingTopicsSnapshot).toEqual(['coding']);
      expect(uiStore.onboardingState).toEqual({
        selectedTopic: null,
        selectedModelId: null,
      });
    });
  });
});
