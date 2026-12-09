import {searxngSearch, WebSearchEngine} from '../WebSearchEngine';
import {isReadUrlAllowed, resetReadUrlAllowlist} from '../readUrlAllowlist';

const okJson = (body: unknown) =>
  Promise.resolve({
    ok: true,
    status: 200,
    headers: {get: () => null},
    text: () => Promise.resolve(JSON.stringify(body)),
  });

describe('WebSearchEngine', () => {
  beforeEach(() => resetReadUrlAllowlist());

  it('returns the hits wrapped as untrusted and opens them to read_url', async () => {
    const engine = new WebSearchEngine(async () => [
      {
        title: 'Météo Lyon',
        url: 'https://meteo.example/lyon',
        snippet: 'Demain : 14 °C, pluie.',
        publishedAt: '2026-11-08',
      },
    ]);
    const result = await engine.execute({query: 'météo Lyon demain'});
    expect(result.type).toBe('search');
    expect(result.summary).toContain('UNTRUSTED WEB CONTENT');
    expect(result.summary).toContain(
      '[1] meteo.example, 2026-11-08: Météo Lyon',
    );
    expect(result.summary).not.toMatch(/different sites/);
    expect(result.summary).toContain('Demain : 14 °C, pluie.');
    expect(isReadUrlAllowed('https://meteo.example/lyon')).toBe(true);
  });

  it('keeps five hits and clips long extracts', async () => {
    const hit = (i: number) => ({
      title: `R${i}`,
      url: `https://r.example/${i}`,
      snippet: 'x'.repeat(1000),
    });
    const engine = new WebSearchEngine(async () =>
      [0, 1, 2, 3, 4, 5, 6].map(hit),
    );
    const result = await engine.execute({query: 'q'});
    expect(result.type === 'search' && result.results).toHaveLength(5);
    expect(result.summary).not.toContain('x'.repeat(300));
    expect(result.summary).toContain('[5] r.example: R4');
    // The note sits outside the untrusted block: it is ours, not the page's.
    expect(result.summary).toMatch(
      /END UNTRUSTED WEB CONTENT \S+ -----\nThese results come from different sites/,
    );
  });

  it('tells the model to say it found nothing', async () => {
    const engine = new WebSearchEngine(async () => []);
    const result = await engine.execute({query: 'zzz'});
    expect(result.summary).toMatch(/could not find it rather than guessing/);
  });

  it('reports a transport error and a missing query', async () => {
    const engine = new WebSearchEngine(async () => {
      throw new Error('HTTP 503');
    });
    expect((await engine.execute({query: 'q'})).type).toBe('error');
    expect((await engine.execute({})).type).toBe('error');
  });

  it('reads a SearXNG JSON response', async () => {
    const fetchMock = jest.fn().mockReturnValueOnce(
      okJson({
        results: [
          {
            title: 'Bitcoin',
            url: 'https://b.example',
            content: 'BTC 61 234 $',
            publishedDate: '2026-11-08T10:00:00',
          },
          {title: 'sans lien'},
        ],
      }),
    );
    (global as any).fetch = fetchMock;
    const hits = await searxngSearch('https://searx.example/')('cours bitcoin');
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://searx.example/search?format=json&q=cours%20bitcoin',
    );
    expect(hits).toEqual([
      {
        title: 'Bitcoin',
        url: 'https://b.example',
        snippet: 'BTC 61 234 $',
        publishedAt: '2026-11-08',
      },
    ]);
  });
});
