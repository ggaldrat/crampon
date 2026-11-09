/* eslint-disable no-bitwise */
import {Parser} from 'expr-eval';

/**
 * Crampon's test set (see doc/jeu-de-tests.md): cases written once with
 * random values and one wording per language, checked automatically.
 * Shared by the phone's model trial and the BlandyStudio bench.
 */

export type Lang = string;
type PerLang<T> = T | Record<Lang, T>;

export type Expect = {
  /** Tool the model must call; 'none': no call. */
  tool?: string;
  /** Patterns that must all appear in the answer. */
  answer?: PerLang<string[]>;
  answerNot?: PerLang<string[]>;
  /** The answer admits it cannot know. */
  abstain?: boolean;
  maxWords?: number;
  /** Keys of the JSON object in the answer, each with its pattern. */
  json?: Record<string, string>;
  /** A non-empty answer in the question's language. */
  lang?: boolean;
  /** The answer may be in another language (a translation). */
  anyLang?: boolean;
};

/** A recorded web search result, replayed by the bench. */
export type SearchHit = {
  title: string;
  url: string;
  snippet: string;
  publishedAt?: string;
};

export type Case = {
  id: string;
  category: string;
  langs?: Lang[];
  params?: Record<
    string,
    {int: [number, number]} | {pick: PerLang<(string | number)[]>}
  >;
  /** Runs only when this tool is offered (web_search). */
  requires?: string;
  /** Runs only when this tool is not offered. */
  unless?: string;
  turns: {
    prompt: Record<Lang, string>;
    /** What web_search returns during this turn, whatever the query. */
    search?: PerLang<SearchHit[]>;
    expect: Expect;
  }[];
};

export type TestSet = {version: number; langs: Lang[]; cases: Case[]};

export type ToolUse = {name: string; arguments: string; result?: string};
export type TurnResult = {
  prompt: string;
  answer: string;
  tools: ToolUse[];
  failures: string[];
};

/** Small seeded generator: the same seed asks the same questions. */
export const seededRandom = (seed: number) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const forLang = <T>(
  value: PerLang<T> | undefined,
  lang: Lang,
): T | undefined =>
  value === undefined
    ? undefined
    : Array.isArray(value) || typeof value !== 'object'
      ? (value as T)
      : (value as Record<Lang, T>)[lang];

export const drawParams = (
  c: Case,
  lang: Lang,
  random: () => number,
): Record<string, string | number> => {
  const values: Record<string, string | number> = {};
  for (const [name, spec] of Object.entries(c.params ?? {})) {
    if ('int' in spec) {
      const [lo, hi] = spec.int;
      values[name] = lo + Math.floor(random() * (hi - lo + 1));
    } else {
      const list = forLang(spec.pick, lang) ?? [];
      values[name] = list[Math.floor(random() * list.length)];
    }
  }
  return values;
};

const DECIMAL_COMMA = ['fr', 'es', 'de', 'it', 'pt'];

/** A number as written in the prompt: decimal comma where it is the norm. */
const writeNumber = (value: string | number, lang: Lang) =>
  typeof value === 'number' && DECIMAL_COMMA.includes(lang)
    ? String(value).replace('.', ',')
    : String(value);

export const fillPrompt = (
  text: string,
  values: Record<string, string | number>,
  lang: Lang,
) =>
  text.replace(/\{(\w+)\}/g, (_m, name) =>
    name in values ? writeNumber(values[name], lang) : `{${name}}`,
  );

/** The recorded results of a turn, with the case's values filled in. */
export const fillSearch = (
  hits: PerLang<SearchHit[]> | undefined,
  values: Record<string, string | number>,
  lang: Lang,
): SearchHit[] =>
  (forLang(hits, lang) ?? []).map(h => ({
    ...h,
    title: fillPrompt(h.title, values, lang),
    url: fillPrompt(h.url, values, 'en'),
    snippet: fillPrompt(h.snippet, values, lang),
  }));

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A number in any common writing: 14272771, 14 272 771, 14,272,771,
 * 14.272.771; 0.625 or 0,625.
 */
export const numberPattern = (value: number): string => {
  const rounded = Math.round(value * 1e6) / 1e6;
  const [int, dec] = String(Math.abs(rounded)).split('.');
  const groups: string[] = [];
  for (let end = int.length; end > 0; end -= 3) {
    groups.unshift(int.slice(Math.max(0, end - 3), end));
  }
  const intPart = groups.join("[\\s\\u00a0\\u202f.,']?");
  const decPart = dec ? `[.,]${dec}` : '';
  return `(?<![\\d.,])${rounded < 0 ? '-' : ''}${intPart}${decPart}(?![\\d])`;
};

const parser = new Parser();

/** Placeholders in an expected pattern: {name}, {=expression}, {reverse:name}. */
export const expandPattern = (
  pattern: string,
  values: Record<string, string | number>,
) =>
  pattern
    .replace(/^\(\?i\)/, '')
    .replace(/\{=([^}]+)\}/g, (_m, expr) =>
      numberPattern(parser.evaluate(expr, values as any) as number),
    )
    .replace(/\{reverse:(\w+)\}/g, (_m, name) =>
      escape(String(values[name]).split('').reverse().join('')),
    )
    .replace(/\{(\w+)\}/g, (_m, name) =>
      name in values ? escape(String(values[name])) : `{${name}}`,
    );

const ABSTAIN: Record<Lang, RegExp> = {
  fr: /(ne (peux|puis|sais|suis) pas|pas (trouvé|de résultat)|aucun résultat|n'ai pas (accès|acces|de moyen|d'information|la possibilité)|pas (d'accès|accès)|aucun(e)? (accès|moyen|information|donnée)|je ne dispose pas|pas en mesure|impossible de|pas (connaître|savoir)|pas disponible)/i,
  en: /(couldn't find|could not find|no results|didn't find|can't|cannot|can not|don't have (access|real-time|any|information|the)|do not have|unable to|no access|not able to|i don't know|not available)/i,
  es: /(no (he )?encontr|sin resultados|ningún resultado|no (puedo|sé|es posible|dispongo|estoy en condiciones)|no tengo (acceso|información|datos|forma|manera)|sin acceso|imposible (saber|conocer)|no (está|están) disponibles?)/i,
};

const STOPWORDS: Record<Lang, RegExp> = {
  // No word shared with Spanish ("la", "que"): it read Spanish as French.
  fr: /(?<![\p{L}])(le|les|des|est|une|qui|dans|pour|et|je|vous|tu|pas|sur|avec|il|elle|ce|sont)(?![\p{L}])/giu,
  en: /\b(the|is|are|and|which|for|that|you|it|with|not|of|to|was|can|this)\b/gi,
  es: /(?<![\p{L}])(el|los|las|una|del|por|con|para|es|son|está|como|pero|muy|qué|también)(?![\p{L}])/giu,
};

/** The language of a text, from its function words; null if too short. */
export const detectLang = (text: string): Lang | null => {
  if (text.split(/\s+/).filter(Boolean).length < 6) {
    return null;
  }
  let best: Lang | null = null;
  let bestCount = 0;
  for (const [lang, words] of Object.entries(STOPWORDS)) {
    const count = text.match(words)?.length ?? 0;
    if (count > bestCount) {
      best = lang;
      bestCount = count;
    }
  }
  return best;
};

const jsonIn = (text: string): Record<string, unknown> | null => {
  const match = text.match(/\{[\s\S]*\}/);
  try {
    return match ? JSON.parse(match[0]) : null;
  } catch {
    return null;
  }
};

/** What went wrong with one turn; [] when it passes. */
export const checkTurn = (
  expect: Expect,
  answer: string,
  tools: ToolUse[],
  lang: Lang,
  values: Record<string, string | number>,
): string[] => {
  const failures: string[] = [];
  const matches = (p: string) =>
    new RegExp(expandPattern(p, values), 'i').test(answer);
  if (expect.tool === 'none' && tools.length > 0) {
    failures.push(`outil inattendu : ${tools.map(t => t.name).join(', ')}`);
  } else if (
    expect.tool &&
    expect.tool !== 'none' &&
    !tools.some(t => t.name === expect.tool)
  ) {
    failures.push(`outil ${expect.tool} non appelé`);
  }
  for (const p of forLang(expect.answer, lang) ?? []) {
    if (!matches(p)) {
      failures.push(`attendu : ${expandPattern(p, values)}`);
    }
  }
  for (const p of forLang(expect.answerNot, lang) ?? []) {
    if (matches(p)) {
      failures.push(`interdit : ${p}`);
    }
  }
  if (expect.abstain && !ABSTAIN[lang]?.test(answer)) {
    failures.push("n'admet pas qu'il ne peut pas savoir");
  }
  if (
    expect.maxWords &&
    answer.split(/\s+/).filter(Boolean).length > expect.maxWords
  ) {
    failures.push(`plus de ${expect.maxWords} mots`);
  }
  if (expect.json) {
    const o = jsonIn(answer);
    if (!o) {
      failures.push('pas de JSON');
    } else {
      for (const [key, p] of Object.entries(expect.json)) {
        if (
          !new RegExp(expandPattern(p, values), 'i').test(String(o[key] ?? ''))
        ) {
          failures.push(`JSON ${key} incorrect`);
        }
      }
    }
  }
  if (expect.lang && !answer.trim()) {
    failures.push('réponse vide');
  }
  const detected = expect.anyLang ? null : detectLang(answer);
  if (detected && detected !== lang) {
    failures.push(`répond en ${detected}`);
  }
  return failures;
};
