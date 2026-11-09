import {Parser} from 'expr-eval';

import {TalentEngine, TalentResult, ToolDefinition} from './types';

/**
 * Crampon: the expression as a model writes it from the user's message
 * ("3916 × 8752", "7 ÷ 2", "2,5 * 4", "35% of 240", "14 272 + 5") rewritten
 * for expr-eval, which reads none of these.
 */
export const normalizeExpression = (expression: string): string =>
  expression
    .replace(/[×✕·]/g, '*')
    .replace(/[÷:]/g, '/')
    .replace(/[−–]/g, '-')
    .replace(/\*\*/g, '^')
    // Digit groups: 14 272 771, 14,272,771
    .replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, '$1')
    .replace(/\b\d{1,3}(?:,\d{3}){2,}\b/g, m => m.replace(/,/g, ''))
    // Decimal comma, outside function arguments: 2,5
    .replace(/(\d),(\d)/g, (m, a, b, offset, all) =>
      /[a-z]\s*\([^)]*$/i.test(all.slice(0, offset)) ? m : `${a}.${b}`,
    )
    // Percent, not modulo: "35% of 240", "15 % * 80", "20%"
    .replace(/(\d+(?:\.\d+)?)\s*%(?!\s*[\d(])/g, '($1/100)')
    .replace(/\)\s*(?:of|de|del)\s+/gi, ') * ');

export class CalculateEngine implements TalentEngine {
  readonly name = 'calculate';
  // allowMemberAccess: false blocks the `(0).constructor.constructor("…")()`
  // sandbox-escape on RN runtimes where Hermes is disabled and a JIT lives
  // behind the Function constructor. Math operators and the standard
  // library still resolve through expr-eval's evaluator without member
  // access, so this only removes a privilege the model never legitimately
  // needs.
  private parser = new Parser({allowMemberAccess: false});

  async execute(args: Record<string, any>): Promise<TalentResult> {
    const expression =
      typeof args.expression === 'string' ? args.expression : '';
    if (!expression) {
      return {
        type: 'error',
        summary: 'calculate: missing or empty "expression" argument',
        errorMessage:
          'expression argument is required and must be a non-empty string',
      };
    }

    try {
      const normalized = normalizeExpression(expression);
      const result = this.parser.evaluate(normalized);
      if (typeof result !== 'number') {
        throw new Error('not a number');
      }
      const precision =
        typeof args.precision === 'number' ? args.precision : 10;
      const formatted = parseFloat(result.toPrecision(precision)).toString();
      return {
        type: 'text',
        summary: `${normalized} = ${formatted}`,
      };
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e);
      // A word instead of numbers ("pleuvoir"): tell the model to answer
      // on its own rather than retry the tool.
      const words = /[a-z]{3,}/i.test(
        expression.replace(
          /\b(sqrt|sin|cos|tan|log|ln|exp|abs|round|floor|ceil|min|max|pi|PI|E)\b/g,
          '',
        ),
      );
      return {
        type: 'error',
        summary: `calculate: failed to evaluate "${expression}"`,
        errorMessage: words
          ? `${errMsg}. This tool only computes numbers; answer the user directly, without it.`
          : errMsg,
      };
    }
  }

  toToolDefinition(): ToolDefinition {
    return {
      type: 'function',
      function: {
        name: 'calculate',
        description:
          'Compute a calculation on numbers (arithmetic, percentages, powers, roots). Only for numbers, never for words.',
        parameters: {
          type: 'object',
          properties: {
            expression: {
              type: 'string',
              description:
                'Mathematical expression to evaluate (e.g., "2^10", "sqrt(144)", "sin(pi/2)").',
            },
            precision: {
              type: 'number',
              description: 'Number of significant digits (default: 10).',
            },
          },
          required: ['expression'],
        },
      },
    };
  }
}
