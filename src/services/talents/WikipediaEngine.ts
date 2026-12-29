import {
  runWikipedia,
  TOOL_SPECS,
  wikipediaLanguage,
  type FetchJson,
} from '../commun';
import {fetchJson} from '../web/http';
import {getDeviceLocale} from '../tts/engines/system/voices';
import {allowReadUrls} from './readUrlAllowlist';

import {
  TalentEngine,
  TalentExecuteContext,
  TalentResult,
  ToolDefinition,
} from './types';

export {wikipediaLanguage};

/** Le réseau du téléphone (délai et taille bornés), pour le code commun. */
export const phoneFetchJson: FetchJson = (url, init) =>
  fetchJson<unknown>(url, {
    method: 'GET',
    headers: init.headers,
    signal: init.signal,
  });

/**
 * Wikipédia par le code commun (crampon-commun/src/wikipedia.ts) ; ici,
 * seulement le réseau et l'autorisation des liens lus pour read_url.
 */
export class WikipediaEngine implements TalentEngine {
  readonly name = 'wikipedia';
  readonly recommendedContextTokens = 500;

  constructor(private getLocale: () => string = getDeviceLocale) {}

  async execute(
    args: Record<string, any>,
    ctx?: TalentExecuteContext,
  ): Promise<TalentResult> {
    const out = await runWikipedia(args, {
      fetchJson: phoneFetchJson,
      locale: this.getLocale(),
      signal: ctx?.signal,
    });
    if (!out.ok) {
      return {type: 'error', summary: out.text, errorMessage: out.error};
    }
    if (out.links) {
      allowReadUrls(out.links);
    }
    return {type: 'text', summary: out.text, links: out.links};
  }

  toToolDefinition(): ToolDefinition {
    const {name, description, parameters} = TOOL_SPECS.wikipedia;
    return {type: 'function', function: {name, description, parameters}};
  }
}
