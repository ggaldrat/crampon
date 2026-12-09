import {
  TalentEngine,
  TalentExecuteContext,
  TalentResult,
  ToolDefinition,
} from './types';
import {fetchJson} from '../web/http';
import {CRAMPON_USER_AGENT} from '../web/userAgent';
import {wrapUntrusted} from './untrustedContent';
import {allowReadUrls} from './readUrlAllowlist';

const MAX_RESULTS = 5;
const PER_SNIPPET_CHARS = 280;

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
  /** ISO date, when the engine gives one. */
  publishedAt?: string;
}

/** Runs one query; throws on transport errors, [] when nothing matches. */
export type SearchFunction = (
  query: string,
  signal?: AbortSignal,
) => Promise<SearchHit[]>;

interface SearxngResponse {
  results?: {
    title?: string;
    url?: string;
    content?: string;
    publishedDate?: string | null;
  }[];
}

/**
 * A SearXNG instance's JSON API (`format=json` must be enabled in its
 * settings.yml). No key: the instance aggregates the public engines.
 */
export const searxngSearch =
  (baseUrl: string): SearchFunction =>
  async (query, signal) => {
    // Built by hand: React Native's URLSearchParams is only partly implemented.
    const url = `${baseUrl.replace(/\/$/, '')}/search?format=json&q=${encodeURIComponent(query)}`;
    const data = await fetchJson<SearxngResponse>(url, {
      method: 'GET',
      headers: {'User-Agent': CRAMPON_USER_AGENT},
      signal,
    });
    return (data.results ?? [])
      .filter(r => r.url)
      .map(r => ({
        title: r.title ?? r.url!,
        url: r.url!,
        snippet: r.content ?? '',
        ...(r.publishedDate ? {publishedAt: r.publishedDate.slice(0, 10)} : {}),
      }));
  };

const clip = (text: string) =>
  text.length > PER_SNIPPET_CHARS
    ? `${text.slice(0, PER_SNIPPET_CHARS).trimEnd()}…`
    : text;

/** The site a hit comes from, without "www.". */
const siteOf = (url: string): string =>
  (/^[a-z]+:\/\/([^/?#]+)/i.exec(url)?.[1] ?? url).replace(/^www\./, '');

// Numbered, with the site and date up front, so a small model can tell the
// sources apart and report each one when they disagree.
const formatHit = (hit: SearchHit, i: number): string =>
  [
    `[${i + 1}] ${siteOf(hit.url)}${hit.publishedAt ? `, ${hit.publishedAt}` : ''}: ${hit.title}`,
    ...(hit.snippet ? [`  ${clip(hit.snippet.trim())}`] : []),
    `  ${hit.url}`,
  ].join('\n');

const DISAGREE_NOTE =
  'These results come from different sites. If they disagree, give each version with its site and date; do not pick one.';

/**
 * Crampon: searches the web through a SearXNG instance (later, peers). The
 * result count is fixed here, not a tool parameter, so a model cannot fill
 * its context with results.
 */
export class WebSearchEngine implements TalentEngine {
  readonly name = 'web_search';
  readonly recommendedContextTokens = 600;

  constructor(private search: SearchFunction) {}

  async execute(
    args: Record<string, any>,
    ctx?: TalentExecuteContext,
  ): Promise<TalentResult> {
    const query = typeof args.query === 'string' ? args.query.trim() : '';
    if (!query) {
      return {
        type: 'error',
        summary: 'web_search: missing or empty "query" argument',
        errorMessage:
          'query argument is required and must be a non-empty string',
      };
    }

    let hits: SearchHit[];
    try {
      hits = (await this.search(query, ctx?.signal)).slice(0, MAX_RESULTS);
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e);
      return {
        type: 'error',
        summary: `web_search: ${errMsg}`,
        errorMessage: errMsg,
      };
    }

    if (hits.length === 0) {
      return {
        type: 'text',
        summary: `web_search: no results for "${query}". Say you could not find it rather than guessing.`,
      };
    }

    allowReadUrls(hits.map(h => h.url));
    const retrievedAt = new Date().toISOString().slice(0, 10);
    const body = [
      `Web search results for "${query}" (retrieved ${retrievedAt}):`,
      ...hits.map(formatHit),
    ].join('\n');
    return {
      type: 'search',
      query,
      results: hits.map(({title, url, snippet}) => ({title, url, snippet})),
      summary:
        hits.length > 1
          ? `${wrapUntrusted(body)}\n${DISAGREE_NOTE}`
          : wrapUntrusted(body),
    };
  }

  toToolDefinition(): ToolDefinition {
    return {
      type: 'function',
      function: {
        name: 'web_search',
        description:
          'Search the web for recent or changing information: news, weather, prices, scores, opening hours, anything after your training. Returns titles, short extracts and links.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description:
                'A short search query, in the language of the question (e.g. "météo Lyon demain").',
            },
          },
          required: ['query'],
        },
      },
    };
  }
}
