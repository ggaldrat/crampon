import {Alert} from 'react-native';
import {makeAutoObservable, when} from 'mobx';
import {makePersistable} from 'mobx-persist-store';
import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  addSpeedSample,
  formatSize,
  MIN_SPEED,
  tooSlow,
  UI_TEXT,
} from '../services/commun';
import {devReportStore} from './DevReportStore';
import {modelStore} from './ModelStore';

/**
 * Crampon: the speed check shared with the computer (commun/speed.ts), in
 * place of the model trial (removed 22/12/2026). After 3 real answers below
 * the threshold, the next model of the phone's tier is proposed once; nothing
 * is downloaded without the user's say-so.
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
        properties: ['speeds', 'offered'],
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
    Alert.alert(
      UI_TEXT.trialSlow,
      `${next.name}${next.size ? ` · ${formatSize(next.size)}` : ''}`,
      [
        {
          text: UI_TEXT.trialKeep,
          style: 'cancel',
          onPress: () =>
            devReportStore.report('speed_choice', {
              model: modelId,
              choice: 'keep',
            }),
        },
        {
          text: UI_TEXT.trialSwitch,
          onPress: () => {
            devReportStore.report('speed_choice', {
              model: modelId,
              choice: 'switch',
              next: next.id,
            });
            this.switchTo(next.id);
          },
        },
      ],
    );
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
    }
  }
}

export const speedCheckStore = new SpeedCheckStore();
