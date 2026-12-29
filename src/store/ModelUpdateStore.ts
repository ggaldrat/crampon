import {makeAutoObservable, runInAction, when} from 'mobx';
import {makePersistable} from 'mobx-persist-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {chatSessionStore} from './ChatSessionStore';
import {devReportStore} from './DevReportStore';
import {ensureDownloaded} from './ensureDownloaded';
import {modelStore} from './ModelStore';
import {speedCheckStore} from './SpeedCheckStore';
import {uiStore} from './UIStore';

import NativeModelTrialService from '../specs/NativeModelTrialService';
import {
  CRAMPON_VERSION,
  failedSince,
  mayDownload,
  MIN_SPEED,
  slowModels,
  UPDATE_CHECK,
  UpdateSwapResult,
  UPDATE_EVENTS,
  updateCheckPassed,
  updateTarget,
} from '../services/commun';

import {Model, ModelOrigin} from '../utils/types';

/**
 * Crampon 0.13 : remplacement automatique du modèle, la règle commune au
 * téléphone et au PC (crampon-commun/src/update.ts) : cible = tête de gamme
 * des règles en ligne hors modèles trop lents ici, « Thinking » ou échoués ;
 * téléchargement en Wi-Fi ; changement quand aucune conversation n'est
 * ouverte ; courte réponse de vérification, retour à l'ancien en cas d'échec ;
 * ancien fichier supprimé ensuite ; mêmes rapports que le PC.
 */
export class ModelUpdateStore {
  /** User switch in Settings. */
  enabled = true;
  /** Models that failed to load or answer: retried after an app update. */
  failedIds: string[] = [];
  /** App version (CRAMPON_VERSION) that recorded failedIds. */
  failedBuild: string | null = null;
  /** Model being downloaded or waiting to be swapped in (hidden from the UI). */
  pendingId: string | null = null;

  private running = false;

  constructor() {
    makeAutoObservable(this, {}, {autoBind: true});
    makePersistable(this, {
      name: 'ModelUpdateStore',
      properties: ['enabled', 'failedIds', 'failedBuild', 'pendingId'],
      storage: AsyncStorage,
    }).then(() => {
      if (
        failedSince(this.failedIds, this.failedBuild, CRAMPON_VERSION)
          .length === 0
      ) {
        runInAction(() => {
          this.failedIds = [];
        });
      }
      when(
        () =>
          modelStore.rulesSettled &&
          modelStore.launchReloadSettled &&
          uiStore.hasCompletedOnboarding,
        () => this.run(),
      );
    });
  }

  setEnabled(value: boolean) {
    this.enabled = value;
    if (value) {
      this.run();
    }
  }

  /** The model chat uses: loaded now, or the one reloaded at next launch. */
  private get currentModel(): Model | undefined {
    return modelStore.activeModel ?? modelStore.lastUsedModel;
  }

  /**
   * The model to install (commun updateTarget). Only from the online rules:
   * when the fetch fails (slow network), the bundled PocketPal floor ranks
   * other models first and must not trigger a swap.
   */
  get target(): Model | undefined {
    const current = this.currentModel;
    if (
      !this.enabled ||
      !modelStore.rulesFetched ||
      current?.origin === ModelOrigin.REMOTE
    ) {
      return undefined;
    }
    const id = updateTarget({
      tier: modelStore.tierPresetIds,
      current: current?.id,
      // 0.14 : trop lents d'après leurs dernières vitesses, jamais pour toujours
      tooSlow: slowModels(speedCheckStore.speeds, MIN_SPEED.phone),
      failed: this.failedIds,
    });
    return id ? modelStore.models.find(m => m.id === id) : undefined;
  }

  async run(): Promise<void> {
    const target = this.target;
    if (this.running || !target) {
      return;
    }
    // 1 to 2 GB: on Wi-Fi only, otherwise at a later launch
    const unmetered = NativeModelTrialService?.isUnmetered?.();
    if (
      !target.isDownloaded &&
      !mayDownload(unmetered === undefined ? null : !unmetered)
    ) {
      devReportStore.report(UPDATE_EVENTS.waitingNetwork, {to: target.id});
      return;
    }
    this.running = true;
    runInAction(() => {
      this.pendingId = target.id;
    });
    devReportStore.report(UPDATE_EVENTS.found, {
      from: this.currentModel?.id,
      to: target.id,
      rulesVersion: modelStore.rulesVersion,
      tier: modelStore.deviceTier,
    });
    try {
      if (!(await ensureDownloaded(target))) {
        devReportStore.report(UPDATE_EVENTS.downloadFailed, {to: target.id});
        return;
      }
      // Never swap under an open conversation or a running generation.
      await when(
        () =>
          chatSessionStore.activeSessionId === null &&
          !chatSessionStore.isGenerating &&
          !modelStore.isGenerationBusy,
      );
      if (this.target?.id === target.id) {
        await this.swap(target);
      }
    } finally {
      runInAction(() => {
        this.pendingId = null;
        this.running = false;
      });
    }
  }

  private async swap(target: Model): Promise<void> {
    const previous = this.currentModel;
    const result = await this.loadAndCheck(target);
    devReportStore.report(UPDATE_EVENTS.swap, {
      from: previous?.id,
      to: target.id,
      result,
    });
    if (result === 'replaced') {
      // Something else loaded a model meanwhile: not the target's fault, so
      // keep both files and try again at the next launch.
      return;
    }
    if (result === 'ok') {
      if (previous) {
        await modelStore.deleteModel(previous).catch(() => {});
      }
      return;
    }
    // Silent failure: hide the load error, go back to the previous model.
    modelStore.clearModelLoadError();
    this.markFailed(target.id);
    if (previous) {
      await modelStore.selectModel(previous).catch(() => {});
    }
    await modelStore.deleteModel(target).catch(() => {});
  }

  /** Load the model and have it produce a few tokens. */
  private async loadAndCheck(target: Model): Promise<UpdateSwapResult> {
    try {
      await modelStore.selectModel(target);
    } catch {
      return 'failed';
    }
    if (modelStore.activeModelId !== target.id) {
      return 'replaced';
    }
    try {
      const lease = await modelStore.acquireGeneration();
      if (!lease) {
        return 'failed';
      }
      try {
        const result = await lease.engine.completion({
          messages: [{role: 'user', content: UPDATE_CHECK.prompt}],
          n_predict: UPDATE_CHECK.maxTokens,
          enable_thinking: false,
        });
        return updateCheckPassed(result.text) ||
          updateCheckPassed(result.content)
          ? 'ok'
          : 'failed';
      } finally {
        lease.end();
      }
    } catch {
      return 'failed';
    }
  }

  private markFailed(id: string) {
    if (this.failedBuild !== CRAMPON_VERSION) {
      this.failedIds = [];
    }
    this.failedBuild = CRAMPON_VERSION;
    if (!this.failedIds.includes(id)) {
      this.failedIds.push(id);
    }
  }
}

export const modelUpdateStore = new ModelUpdateStore();
