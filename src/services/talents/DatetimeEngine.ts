import {
  deviceClockNote as commonClockNote,
  runDatetime,
  TOOL_SPECS,
} from '../commun';

import {TalentEngine, TalentResult, ToolDefinition} from './types';

/** L'horloge du téléphone, mise dans l'invite (code commun). */
export const deviceClockNote = (now: Date): string =>
  commonClockNote(now, 'phone');

export class DatetimeEngine implements TalentEngine {
  readonly name = 'datetime';

  async execute(args: Record<string, any>): Promise<TalentResult> {
    const out = runDatetime(args);
    return out.ok
      ? {type: 'text', summary: out.text}
      : {type: 'error', summary: out.text, errorMessage: out.error};
  }

  toToolDefinition(): ToolDefinition {
    const {name, description, parameters} = TOOL_SPECS.datetime;
    return {type: 'function', function: {name, description, parameters}};
  }
}
