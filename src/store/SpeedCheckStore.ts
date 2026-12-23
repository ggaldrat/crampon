import {makeAutoObservable, runInAction, when} from 'mobx';
import {makePersistable} from 'mobx-persist-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  addSpeedSample,
  isThinkingModel,
  MIN_SPEED,
  tooSlow,
} from '../services/commun';
import NativeModelTrialService from '../specs/NativeModelTrialService';
import {devReportStore} from './DevReportStore';
import {modelStore} from './ModelStore';

/**
 * Crampon: the speed check shared with the computer (commun/speed.ts), in
 * place of the model trial (removed 22/12/2026). After 3 real answers below
 * the threshold, Crampon moves once, by itself, to the next model of the
 * phone's tier (no choice to make, 22/12/2026), downloaded on Wi-Fi only.
 */
export class SpeedCheckStore {
  speeds: Record<string, number[]> = {};
  /** Models for which the proposal was already made. */
  offered: string[] = [];

  constructor() {
    makeAutoObservable(this, {}, {autoBind: true});
    Promise.resolve(
      makePersistable(this, {
        name: 'SpeedCheckStore',
        properties: ['speeds', 'offered', 'pending'],
        storage: AsyncStorage,
      }),
    ).catch(() => {});
    // Essai 12 : un téléphone resté sur un modèle « Thinking » revient au
    // modèle qu'il utilisait avant, s'il est encore là.
    when(
      () => modelStore.launchReloadSettled,
      () => {
        this.restoreFromThinking().catch(() => {});
      },
    );
  }

  /**
   * The next lighter model of the tier, never a "Thinking" one (its raw
   * reasoning shows in the chat, essai 12).
   */
  lighterThan(modelId: string) {
    const ids = modelStore.tierPresetIds;
    const index = ids.indexOf(modelId);
    const current = modelStore.models.find(m => m.id === modelId);
    const after = index >= 0 ? ids.slice(index + 1) : ids;
    return after
      .filter(id => id !== modelId && !isThinkingModel(id))
      .map(id => modelStore.models.find(m => m.id === id))
      .find(m => !!m && !(current?.size && m.size && m.size >= current.size));
  }

  /** Leaves a "Thinking" model for a downloaded one that answers directly. */
  async restoreFromThinking() {
    const active = modelStore.activeModel ?? modelStore.lastUsedModel;
    if (!active || !isThinkingModel(active.id)) {
      return;
    }
    const usable = modelStore.models.filter(
      m => m.isDownloaded && m.id !== active.id && !isThinkingModel(m.id),
    );
    // Préférence : le modèle quitté pour lenteur, puis un modèle déjà mesuré.
    const back =
      [...this.offered]
        .reverse()
        .map(id => usable.find(m => m.id === id))
        .find(Boolean) ??
      usable.find(m => this.speeds[m.id]?.length) ??
      usable[0];
    if (!back) {
      // Rien d'autre sur le téléphone : le premier modèle de la gamme qui
      // répond directement, téléchargé en Wi-Fi (installation neuve).
      const first = modelStore.tierPresetIds.find(id => !isThinkingModel(id));
      if (first) {
        devReportStore.report('speed_restore', {from: active.id, model: first});
        this.pending = first;
        this.trySwitch();
      }
      return;
    }
    await modelStore.selectModel(back);
    devReportStore.report('speed_restore', {from: active.id, model: back.id});
  }

  record(modelId: string | undefined, tps?: number, tokens?: number) {
    this.trySwitch();
    if (!modelId) {
      return;
    }
    const before = this.speeds[modelId] ?? [];
    const list = addSpeedSample(before, tps, tokens);
    if (list === before) {
      return;
    }
    // La vitesse est toujours notée (About l'affiche) ; un modèle déjà jugé
    // lent ne déclenche pas un second changement.
    runInAction(() => {
      this.speeds = {...this.speeds, [modelId]: list};
    });
    if (this.offered.includes(modelId)) {
      return;
    }
    const median = tooSlow(list, MIN_SPEED.phone);
    if (median === null) {
      return;
    }
    this.offered = [...this.offered, modelId];
    const next = this.lighterThan(modelId);
    devReportStore.report('speed_slow', {
      model: modelId,
      speeds: list,
      median,
      threshold: MIN_SPEED.phone,
      proposed: next?.id ?? null,
    });
    if (!next) {
      return;
    }
    // Option a (22/12/2026) : aucun choix, Crampon passe seul au modèle plus
    // léger, téléchargé en Wi-Fi seulement.
    this.pending = next.id;
    this.trySwitch();
  }

  /** The lighter model waiting for Wi-Fi, if any. */
  pending: string | null = null;

  /** Starts the pending switch when on Wi-Fi; called after every answer. */
  trySwitch() {
    const id = this.pending;
    if (!id || NativeModelTrialService?.isUnmetered?.() === false) {
      return;
    }
    this.pending = null;
    devReportStore.report('speed_switch', {next: id});
    this.switchTo(id);
  }

  private async switchTo(id: string) {
    const model = () => modelStore.models.find(m => m.id === id);
    if (!model()?.isDownloaded) {
      await modelStore.checkSpaceAndDownload(id);
      await when(
        () =>
          !!model()?.isDownloaded ||
          modelStore.downloadError?.metadata?.modelId === id,
      );
    }
    const m = model();
    if (m?.isDownloaded) {
      await modelStore.selectModel(m).catch(() => {});
      devReportStore.report('speed_switched', {model: id});
    }
  }
}

export const speedCheckStore = new SpeedCheckStore();
