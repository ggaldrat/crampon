import {runCalculate, TOOL_SPECS, normalizeExpression} from '../commun';

import {TalentEngine, TalentResult, ToolDefinition} from './types';

export {normalizeExpression};

/**
 * La calculatrice du code commun (crampon-commun/src/calc.ts) : un analyseur
 * qui ne fait que des calculs, sans eval (remplace expr-eval).
 */
export class CalculateEngine implements TalentEngine {
  readonly name = 'calculate';

  async execute(args: Record<string, any>): Promise<TalentResult> {
    const out = runCalculate(args);
    return out.ok
      ? {type: 'text', summary: out.text}
      : {type: 'error', summary: out.text, errorMessage: out.error};
  }

  toToolDefinition(): ToolDefinition {
    const {name, description, parameters} = TOOL_SPECS.calculate;
    return {type: 'function', function: {name, description, parameters}};
  }
}
