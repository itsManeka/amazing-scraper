import { SearchResultParser } from '../../src/infrastructure/parsers/SearchResultParser';

describe('SearchResultParser', () => {
  const parser = new SearchResultParser();

  describe('extractSearchResultAsins', () => {
    it('extractSearchResultAsins ignora resultados sem data-asin ou com data-asin vazio na ordem do documento', () => {
      const html = `
        <div data-component-type="s-search-result" data-asin="B000000001"></div>
        <div data-component-type="s-search-result" data-asin=""></div>
        <div data-component-type="s-search-result"></div>
        <div data-component-type="s-search-result" data-asin="B000000002"></div>
      `;

      expect(parser.extractSearchResultAsins(html)).toEqual(['B000000001', 'B000000002']);
    });

    it('extractSearchResultAsins retorna lista vazia sem resultados', () => {
      expect(parser.extractSearchResultAsins('<html><body></body></html>')).toEqual([]);
    });
  });

  describe('hasNextSearchPage', () => {
    it('hasNextSearchPage seletor de proxima pagina 1 devolve true', () => {
      const html = '<span class="s-pagination-next">Proxima</span>';

      expect(parser.hasNextSearchPage(html)).toBe(true);
    });

    it('hasNextSearchPage seletor de proxima pagina 2 devolve true', () => {
      const html = '<a class="s-pagination-next s-pagination-disabled" href="#">Proxima</a>';

      expect(parser.hasNextSearchPage(html)).toBe(true);
    });

    it('hasNextSearchPage seletor de proxima pagina 3 devolve true', () => {
      const html = '<ul><li class="a-last"><a href="/s?page=2">Proxima</a></li></ul>';

      expect(parser.hasNextSearchPage(html)).toBe(true);
    });

    it('hasNextSearchPage sem nenhum seletor devolve false', () => {
      expect(parser.hasNextSearchPage('<html><body><p>Sem paginacao</p></body></html>')).toBe(false);
    });

    it('hasNextSearchPage com proxima pagina desabilitada fora dos seletores devolve false', () => {
      const html = '<span class="s-pagination-next s-pagination-disabled">Proxima</span>';

      expect(parser.hasNextSearchPage(html)).toBe(false);
    });
  });
});
