/**
 * Runs the test set against a llama-server (same llama.cpp as the app's
 * llama.rn), asking each question the way the chat does: system prompt, the
 * tools picked for the question, the agent loop, real tool execution.
 *
 *   CRAMPON_BENCH_URL=http://127.0.0.1:8090 CRAMPON_BENCH_MODEL=Qwen3.5-2B \
 *     npx jest -c crampon-tests/jest.bench.config.js
 *
 * CRAMPON_BENCH_TOOLS: 'router' (the chat today), 'all' (every tool,
 * every message) or 'web' (all, plus web_search replaying each case's
 * recorded results). CRAMPON_BENCH_SEEDS: comma-separated seeds (default 1).
 * CRAMPON_BENCH_TEMP: sampling temperature (default 0; the chat uses 0.7).
 * CRAMPON_BENCH_LANGS: comma-separated languages (default: the set's).
 * CRAMPON_BENCH_CACHE: '0' turns llama-server's prompt cache off (about ten
 * times slower, but runs repeat exactly).
 *
 * The clock is frozen, so two runs of the same setup send the same prompts.
 */
import * as fs from 'fs';
import * as path from 'path';

import {runAgent, DEFAULT_MAX_TURNS} from '../src/services/agent/AgentRunner';
import {
  asksDateOrTime,
  collectSystemPromptFragments,
  deriveToolSchemas,
  deviceClockNote,
  selectTalents,
} from '../src/services/talents';
import {CalculateEngine} from '../src/services/talents/CalculateEngine';
import {DatetimeEngine} from '../src/services/talents/DatetimeEngine';
import {ReadUrlEngine} from '../src/services/talents/ReadUrlEngine';
import {WebSearchEngine} from '../src/services/talents/WebSearchEngine';
import {WikipediaEngine} from '../src/services/talents/WikipediaEngine';
import {
  assembleMessages,
  cramponSystemPrompt,
  deviceLanguageNote,
} from '../src/utils/systemPromptResolver';
import type {CompletionEngine} from '../src/utils/completionTypes';

import {
  checkTurn,
  drawParams,
  fillPrompt,
  fillSearch,
  SearchHit,
  seededRandom,
  TestSet,
  ToolUse,
  TurnResult,
} from './cases';

const URL = process.env.CRAMPON_BENCH_URL;
const MODEL = process.env.CRAMPON_BENCH_MODEL ?? 'model';
const TOOLS = process.env.CRAMPON_BENCH_TOOLS ?? 'router';
const SEEDS = (process.env.CRAMPON_BENCH_SEEDS ?? '1').split(',').map(Number);
const OUT =
  process.env.CRAMPON_BENCH_OUT ?? '/data/crampon-build/bench/results';
const TEMP = Number(process.env.CRAMPON_BENCH_TEMP ?? 0);
const LANGS = process.env.CRAMPON_BENCH_LANGS
  ? process.env.CRAMPON_BENCH_LANGS.split(',')
  : undefined;
const CACHE = process.env.CRAMPON_BENCH_CACHE !== '0';
const ALL_TOOLS = [
  'calculate',
  'datetime',
  'wikipedia',
  'read_url',
  ...(TOOLS === 'web' ? ['web_search'] : []),
];
const CLOCK = new Date('2026-06-15T10:00:00Z');

/** llama-server's OpenAI endpoint, shaped like llama.rn's completion. */
const serverEngine = (seed: number): CompletionEngine => ({
  completion: async (params: any, callback) => {
    const response = await fetch(`${URL}/v1/chat/completions`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        messages: params.messages,
        tools: params.tools,
        max_tokens: params.n_predict,
        temperature: TEMP,
        seed,
        cache_prompt: CACHE,
        chat_template_kwargs: {enable_thinking: false},
      }),
    });
    const body: any = await response.json();
    if (!response.ok) {
      throw new Error(JSON.stringify(body).slice(0, 300));
    }
    const message = body.choices[0].message;
    const data = {
      content: message.content ?? '',
      reasoning_content: message.reasoning_content ?? '',
      tool_calls: message.tool_calls ?? [],
    };
    callback?.(data as any);
    return {
      ...data,
      text: data.content,
      timings: {
        predicted_per_second: body.timings?.predicted_per_second,
        prompt_per_second: body.timings?.prompt_per_second,
      },
    } as any;
  },
  stopCompletion: async () => {},
});

const engines = (lang: string, hits: SearchHit[]) => {
  const list = [
    new WebSearchEngine(async () => hits),
    new CalculateEngine(),
    new DatetimeEngine(),
    new WikipediaEngine(() => lang),
    new ReadUrlEngine(),
  ];
  return (name: string) => list.find(e => e.name === name);
};

/** One user message through the chat: the reply text and the tools it used. */
const ask = async (
  history: {role: string; content: string}[],
  question: string,
  lang: string,
  seed: number,
  hits: SearchHit[],
) => {
  const names = TOOLS === 'router' ? selectTalents(question) : ALL_TOOLS;
  const now = new Date();
  const messages = assembleMessages(
    [{role: 'system', content: cramponSystemPrompt(TOOLS === 'web')}],
    [
      ...collectSystemPromptFragments(names, {
        now,
        maxToolTurns: DEFAULT_MAX_TURNS,
      }),
      ...(asksDateOrTime(question) ? [deviceClockNote(now)] : []),
      deviceLanguageNote(lang),
    ],
    [...history, {role: 'user', content: question}] as any,
  );
  // web_search is not in the app's registry until a SearXNG address is set.
  const tools = [
    ...deriveToolSchemas(names),
    ...(names.includes('web_search')
      ? [new WebSearchEngine(async () => []).toToolDefinition()]
      : []),
  ];
  let answer = '';
  const used: ToolUse[] = [];
  for await (const event of runAgent({
    engine: serverEngine(seed),
    initialParams: {
      messages,
      ...(tools.length ? {tools} : {}),
      n_predict: 512,
    } as any,
    allowedTalentNames: names,
    talentLookup: engines(lang, hits),
    triggerMarkers: [],
    messageId: 'bench',
  })) {
    if (event.type === 'token' && event.delta.content) {
      answer += event.delta.content;
    } else if (event.type === 'tool_call_started') {
      used.push({
        name: event.call.function.name,
        arguments: event.call.function.arguments,
      });
    } else if (event.type === 'tool_call_finished') {
      const use = used.find(
        u => u.name === event.outcome.toolName && !u.result,
      );
      if (use) {
        use.result = event.outcome.responseContent.slice(0, 200);
      }
    } else if (event.type === 'run_failed') {
      throw event.error;
    }
  }
  return {answer: answer.trim(), tools: used};
};

const describeIfServer = URL ? describe : describe.skip;

describeIfServer('Crampon test set', () => {
  jest.setTimeout(6 * 60 * 60 * 1000);

  it('scores the model', async () => {
    // Only Date is frozen; timers keep running for fetch and timeouts.
    jest.useFakeTimers({
      now: CLOCK,
      doNotFake: [
        'hrtime',
        'nextTick',
        'performance',
        'queueMicrotask',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'requestIdleCallback',
        'cancelIdleCallback',
        'setImmediate',
        'clearImmediate',
        'setInterval',
        'clearInterval',
        'setTimeout',
        'clearTimeout',
      ],
    });
    const set: TestSet = JSON.parse(
      fs.readFileSync(path.join(__dirname, 'cases.json'), 'utf8'),
    );
    const rows: any[] = [];
    for (const seed of SEEDS) {
      for (const lang of LANGS ?? set.langs) {
        const random = seededRandom(seed * 1000 + lang.charCodeAt(0));
        for (const c of set.cases) {
          if (c.langs && !c.langs.includes(lang)) {
            continue;
          }
          // Drawn before skipping, so every mode asks the same values.
          const values = drawParams(c, lang, random);
          // Math.random feeds the untrusted-content nonce, which lands in
          // the prompt: seed it per case so tool results repeat exactly.
          jest
            .spyOn(Math, 'random')
            .mockImplementation(
              seededRandom(
                seed * 1000003 +
                  [...`${lang}:${c.id}`].reduce(
                    (h, ch) => (h * 31 + ch.charCodeAt(0)) % 2147483647,
                    0,
                  ),
              ),
            );
          const offered = TOOLS === 'router' ? [] : ALL_TOOLS;
          if (
            (c.requires && !offered.includes(c.requires)) ||
            (c.unless && offered.includes(c.unless))
          ) {
            continue;
          }
          const history: {role: string; content: string}[] = [];
          const turns: TurnResult[] = [];
          const start = performance.now();
          for (const turn of c.turns) {
            const prompt = fillPrompt(turn.prompt[lang], values, lang);
            let reply: {answer: string; tools: ToolUse[]};
            try {
              reply = await ask(
                history,
                prompt,
                lang,
                seed,
                fillSearch(turn.search, values, lang),
              );
            } catch (e) {
              reply = {answer: `ERREUR ${String(e).slice(0, 200)}`, tools: []};
            }
            turns.push({
              prompt,
              ...reply,
              failures: checkTurn(
                turn.expect,
                reply.answer,
                reply.tools,
                lang,
                values,
              ),
            });
            history.push(
              {role: 'user', content: prompt},
              {role: 'assistant', content: reply.answer},
            );
          }
          const ok = turns.every(t => t.failures.length === 0);
          rows.push({
            seed,
            lang,
            id: c.id,
            category: c.category,
            ok,
            ms: Math.round(performance.now() - start),
            turns,
          });
          process.stdout.write(`${ok ? 'OK' : '--'} ${seed} ${lang} ${c.id}\n`);
        }
      }
    }

    const score = (filter: (r: any) => boolean) => {
      const subset = rows.filter(filter);
      return `${subset.filter(r => r.ok).length}/${subset.length}`;
    };
    const summary: Record<string, string> = {total: score(() => true)};
    for (const key of new Set(rows.map(r => `${r.lang} ${r.category}`))) {
      const [lang, category] = key.split(' ');
      summary[key] = score(r => r.lang === lang && r.category === category);
    }
    for (const lang of LANGS ?? set.langs) {
      summary[lang] = score(r => r.lang === lang);
    }
    fs.mkdirSync(OUT, {recursive: true});
    jest.useRealTimers();
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    const file = path.join(
      OUT,
      `${stamp}_${MODEL}_${TOOLS}_t${TEMP}${CACHE ? '' : '_nocache'}.json`,
    );
    fs.writeFileSync(
      file,
      JSON.stringify(
        {
          setVersion: set.version,
          model: MODEL,
          tools: TOOLS,
          temperature: TEMP,
          cache: CACHE,
          seeds: SEEDS,
          summary,
          rows,
        },
        null,
        1,
      ),
    );
    process.stdout.write(`${JSON.stringify(summary, null, 1)}\n${file}\n`);
  });
});
