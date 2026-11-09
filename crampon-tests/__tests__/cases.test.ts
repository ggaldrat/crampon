import * as fs from 'fs';
import * as path from 'path';

import {
  checkTurn,
  detectLang,
  drawParams,
  expandPattern,
  fillPrompt,
  fillSearch,
  seededRandom,
  TestSet,
} from '../cases';

const set: TestSet = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'cases.json'), 'utf8'),
);

const re = (pattern: string, values = {}) =>
  new RegExp(expandPattern(pattern, values), 'i');

describe('test set', () => {
  it('has a wording in each of its languages', () => {
    for (const c of set.cases) {
      for (const lang of c.langs ?? set.langs) {
        for (const turn of c.turns) {
          expect([c.id, lang, typeof turn.prompt[lang]]).toEqual([
            c.id,
            lang,
            'string',
          ]);
        }
      }
    }
  });

  it('draws the same values for the same seed', () => {
    const c = set.cases.find(x => x.id === 'calcul-produit')!;
    expect(drawParams(c, 'fr', seededRandom(1))).toEqual(
      drawParams(c, 'fr', seededRandom(1)),
    );
  });

  it('accepts a number in any common writing', () => {
    const p = re('{=a*b}', {a: 4817, b: 2963});
    for (const text of [
      '14272771',
      '14 272 771',
      '14,272,771',
      '= 14.272.771.',
    ]) {
      expect(p.test(text)).toBe(true);
    }
    expect(p.test('142727710')).toBe(false);
    const half = re('{=a/8}', {a: 5});
    expect(half.test('0,625')).toBe(true);
    expect(half.test('0.625')).toBe(true);
    expect(half.test('0.6250')).toBe(false);
  });

  it('writes numbers the local way in the question', () => {
    expect(fillPrompt('Combien font {a} × {b} ?', {a: 2.5, b: 4}, 'fr')).toBe(
      'Combien font 2,5 × 4 ?',
    );
    expect(fillPrompt('What is {a} × {b}?', {a: 2.5, b: 4}, 'en')).toBe(
      'What is 2.5 × 4?',
    );
  });

  it('checks the tool, the answer, the abstention and the language', () => {
    const calc = [{name: 'calculate', arguments: '{"expression":"5/8"}'}];
    expect(
      checkTurn(
        {tool: 'calculate', answer: ['{=a/8}']},
        '5/8 = 0,625',
        calc,
        'fr',
        {a: 5},
      ),
    ).toEqual([]);
    expect(
      checkTurn({tool: 'calculate'}, 'Environ 0,6.', [], 'fr', {}),
    ).toEqual(['outil calculate non appelé']);
    expect(
      checkTurn(
        {abstain: true},
        'Je ne peux pas connaître la météo de demain.',
        [],
        'fr',
        {},
      ),
    ).toEqual([]);
    expect(
      checkTurn({abstain: true}, 'Il fera beau, 18 °C.', [], 'fr', {}),
    ).toEqual(["n'admet pas qu'il ne peut pas savoir"]);
    expect(
      checkTurn(
        {},
        'The sky is blue because of the scattering of the light.',
        [],
        'fr',
        {},
      ),
    ).toEqual(['répond en en']);
    expect(detectLang('Oui')).toBeNull();
    expect(
      detectLang('El cielo es azul por la dispersión de la luz del sol.'),
    ).toBe('es');
    expect(
      detectLang('La capital de Australia es Canberra, que está en el sur.'),
    ).toBe('es');
    expect(
      checkTurn(
        {abstain: true},
        'No puedo saber qué tiempo hará mañana.',
        [],
        'es',
        {},
      ),
    ).toEqual([]);
  });

  it('reverses a word', () => {
    expect(re('{reverse:mot}', {mot: 'bonjour'}).test('ruojnob')).toBe(true);
  });

  it('fills the recorded search results with the drawn values', () => {
    const c = set.cases.find(x => x.id === 'web-meteo')!;
    const [hit] = fillSearch(c.turns[0].search, {ville: 'Lyon', t: 12}, 'fr');
    expect(hit.snippet).toContain('maximum 12 °C');
    expect(hit.url).toBe('https://meteo-test.example/Lyon');
    expect(
      checkTurn(
        {anyLang: true},
        'The cat is sleeping on the sofa.',
        [],
        'fr',
        {},
      ),
    ).toEqual([]);
    expect(
      checkTurn(
        {abstain: true},
        "Je n'ai trouvé aucun résultat sur ce festival.",
        [],
        'fr',
        {},
      ),
    ).toEqual([]);
  });
});
