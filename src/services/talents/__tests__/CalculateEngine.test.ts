import {CalculateEngine} from '../CalculateEngine';

describe('CalculateEngine', () => {
  const engine = new CalculateEngine();

  it('exposes name "calculate"', () => {
    expect(engine.name).toBe('calculate');
  });

  it('evaluates basic arithmetic', async () => {
    const result = await engine.execute({expression: '2 + 3'});
    expect(result.type).toBe('text');
    expect(result.summary).toBe('2 + 3 = 5');
  });

  it('evaluates division with precision', async () => {
    const result = await engine.execute({expression: '10 / 3'});
    expect(result.type).toBe('text');
    expect(result.summary).toMatch(/^10 \/ 3 = 3\.33333/);
  });

  it('evaluates exponentiation', async () => {
    const result = await engine.execute({expression: '2^10'});
    expect(result.type).toBe('text');
    expect(result.summary).toBe('2^10 = 1024');
  });

  it('evaluates sqrt', async () => {
    const result = await engine.execute({expression: 'sqrt(144)'});
    expect(result.type).toBe('text');
    expect(result.summary).toBe('sqrt(144) = 12');
  });

  it('evaluates trigonometric functions', async () => {
    const result = await engine.execute({expression: 'sin(PI / 2)'});
    expect(result.type).toBe('text');
    expect(result.summary).toMatch(/sin\(PI \/ 2\) = 1/);
  });

  it('respects custom precision parameter', async () => {
    const result = await engine.execute({
      expression: '1 / 3',
      precision: 4,
    });
    expect(result.type).toBe('text');
    expect(result.summary).toBe('1 / 3 = 0.3333');
  });

  it('returns error for empty expression', async () => {
    const result = await engine.execute({expression: ''});
    expect(result.type).toBe('error');
    if (result.type === 'error') {
      expect(result.errorMessage).toMatch(/expression argument is required/);
    }
  });

  it('returns error for missing expression', async () => {
    const result = await engine.execute({});
    expect(result.type).toBe('error');
    if (result.type === 'error') {
      expect(result.errorMessage).toMatch(/expression argument is required/);
    }
  });

  it('returns error for invalid expression', async () => {
    const result = await engine.execute({expression: '2 +'});
    expect(result.type).toBe('error');
    if (result.type === 'error') {
      expect(result.summary).toMatch(/failed to evaluate/);
    }
  });

  it('rejects JavaScript code (no eval)', async () => {
    const result = await engine.execute({
      expression: 'process.exit(1)',
    });
    expect(result.type).toBe('error');
  });

  it('rejects function constructor attacks', async () => {
    const result = await engine.execute({
      expression: 'constructor.constructor("return this")()',
    });
    expect(result.type).toBe('error');
  });

  // --- Additional edge cases ---

  // Crampon (code commun) : une division par zéro est une erreur, pas « Infinity »
  // qu'un petit modèle recopierait comme un résultat.
  it('refuses a division by zero', async () => {
    expect((await engine.execute({expression: '1 / 0'})).type).toBe('error');
    expect((await engine.execute({expression: '-1 / 0'})).type).toBe('error');
  });

  it('handles very large numbers without crash', async () => {
    const result = await engine.execute({expression: '2^1000'});
    expect(result.type).toBe('text');
    // Should not error, value is Infinity for floats beyond range
    expect(result.summary).toMatch(/2\^1000 = /);
  });

  it('rejects require() injection', async () => {
    const result = await engine.execute({
      expression: 'require("child_process")',
    });
    expect(result.type).toBe('error');
  });

  it('rejects import() injection', async () => {
    const result = await engine.execute({
      expression: 'import("fs")',
    });
    expect(result.type).toBe('error');
  });

  it('evaluates parenthesized sub-expressions', async () => {
    const result = await engine.execute({expression: '(2 + 3) * 4'});
    expect(result.type).toBe('text');
    expect(result.summary).toBe('(2 + 3) * 4 = 20');
  });

  it('evaluates modulo operator', async () => {
    const result = await engine.execute({expression: '10 % 3'});
    expect(result.type).toBe('text');
    expect(result.summary).toBe('10 % 3 = 1');
  });

  it('handles non-string expression argument gracefully', async () => {
    const result = await engine.execute({expression: 42 as any});
    expect(result.type).toBe('error');
    if (result.type === 'error') {
      expect(result.errorMessage).toMatch(/expression argument is required/);
    }
  });

  it('handles negative results', async () => {
    const result = await engine.execute({expression: '3 - 10'});
    expect(result.type).toBe('text');
    expect(result.summary).toBe('3 - 10 = -7');
  });

  // Crampon (code commun) : log est décimal (comme à l'école), ln naturel.
  it('evaluates log/ln functions', async () => {
    expect((await engine.execute({expression: 'ln(E)'})).summary).toMatch(
      /ln\(E\) = 1/,
    );
    expect((await engine.execute({expression: 'log(100)'})).summary).toMatch(
      /log\(100\) = 2/,
    );
  });

  // SEC-2: expr-eval defaults `allowMemberAccess: true`, which exposes
  // `(0).constructor.constructor("…")()` as a sandbox escape on any RN
  // runtime where Hermes is disabled and Function() can be invoked. The
  // engine pins the parser to `{allowMemberAccess: false}` so member
  // access expressions are rejected at parse time.
  it('rejects member-access expressions (sandbox-escape lockdown)', async () => {
    const result = await engine.execute({
      expression: '(0).constructor.constructor("return 1")()',
    });
    expect(result.type).toBe('error');
    if (result.type === 'error') {
      expect(result.summary).toMatch(/failed to evaluate/);
    }
  });

  it.each([
    ['3916 × 8752', 34272832],
    ['7 ÷ 2', 3.5],
    ['2,5 * 4', 10],
    ['14 272 771 + 1', 14272772],
    ['14,272,771 + 1', 14272772],
    ['35% of 240', 84],
    ['15 % * 80', 12],
    ['max(1,5)', 5],
    ['2**10', 1024],
  ])('reads the way models write %s', async (expression, value) => {
    const result = await engine.execute({expression});
    expect(result.type).toBe('text');
    expect(result.summary).toMatch(new RegExp(`= ${value}$`));
  });

  it('tells the model to answer alone when given words', async () => {
    const result = await engine.execute({expression: '"pleuvoir"'});
    expect(result.type).toBe('error');
    if (result.type === 'error') {
      expect(result.errorMessage).toMatch(/answer the user directly/);
    }
  });
});
