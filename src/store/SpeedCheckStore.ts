import {makeAutoObservable, when} from 'mobx';
import {makePersistable} from 'mobx-persist-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {addSpeedSample, MIN_SPEED, tooSlow} from '../services/commun';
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
  }

  /** The next model of the tier after this one, if any. */
  lighterThan(modelId: string) {
    const ids = modelStore.tierPresetIds;
    const index = ids.indexOf(modelId);
    const next = index >= 0 ? ids[index + 1] : ids[0];
    return next && next !== modelId
      ? modelStore.models.find(m => m.id === next)
      : undefined;
  }

  record(modelId: string | undefined, tps?: number, tokens?: number) {
    this.trySwitch();
    if (!modelId || this.offered.includes(modelId)) {
      return;
    }
    const before = this.speeds[modelId] ?? [];
    const list = addSpeedSample(before, tps, tokens);
    if (list === before) {
      return;
    }
    this.speeds = {...this.speeds, [modelId]: list};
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
