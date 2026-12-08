import * as cheerio from 'cheerio';
import { Logger } from '../../src/application/ports/Logger';
import { OfferAvailabilityParser } from '../../src/infrastructure/parsers/OfferAvailabilityParser';

function availabilityPage(text: string, extra = ''): cheerio.CheerioAPI {
  return cheerio.load(`<div id="availability"><span class="primary-availability-message">${text}</span></div>${extra}`);
}

function spyLogger(): Logger & { warn: jest.Mock } {
  return { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
}

describe('OfferAvailabilityParser', () => {
  const parser = new OfferAvailabilityParser();

  describe('extractOfferId', () => {
    it('retorna undefined quando a pagina nao tem #merchantID (caso vazio)', () => {
      expect(parser.extractOfferId(cheerio.load('<div></div>'))).toBeUndefined();
    });

    it('retorna o value do #merchantID (caso comum)', () => {
      const $ = cheerio.load('<input id="merchantID" value="OFFER123" />');
      expect(parser.extractOfferId($)).toBe('OFFER123');
    });

    it('retorna undefined quando o value esta vazio (caso degenerado)', () => {
      const $ = cheerio.load('<input id="merchantID" value="" />');
      expect(parser.extractOfferId($)).toBeUndefined();
    });
  });

  describe('extractAvailability', () => {
    it('C2445 sem offerId -> inStock false mesmo com texto Em estoque', () => {
      const result = parser.extractAvailability(availabilityPage('Em estoque'), undefined);
      expect(result.inStock).toBe(false);
    });

    it('em estoque com offerId -> inStock true, sem warn (caso comum)', () => {
      const logger = spyLogger();
      const result = parser.extractAvailability(availabilityPage('Em estoque'), 'OFFER123', logger);
      expect(result).toEqual({ inStock: true, isPreOrder: false });
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('sem texto de disponibilidade nem offerId -> inStock false, isPreOrder false, sem warn (caso vazio)', () => {
      const logger = spyLogger();
      const result = parser.extractAvailability(cheerio.load('<div></div>'), undefined, logger);
      expect(result).toEqual({ inStock: false, isPreOrder: false });
      expect(logger.warn).not.toHaveBeenCalled();
    });

    it('C2446 indisponivel, texto 1 -> inStock false', () => {
      const result = parser.extractAvailability(availabilityPage('Não disponível'), 'OFFER123');
      expect(result.inStock).toBe(false);
    });

    it('C2447 indisponivel, texto 2 -> inStock false', () => {
      const result = parser.extractAvailability(availabilityPage('Indisponível'), 'OFFER123');
      expect(result.inStock).toBe(false);
    });

    it('C2448 indisponivel, texto 3 -> inStock false', () => {
      const result = parser.extractAvailability(availabilityPage('Temporariamente indisponível'), 'OFFER123');
      expect(result.inStock).toBe(false);
    });

    it('C2449 pre-venda por botao -> isPreOrder true; sem botao e sem texto -> false', () => {
      const withButton = parser.extractAvailability(
        availabilityPage('', '<span class="a-button-preorder"></span>'),
        'OFFER123',
      );
      expect(withButton.isPreOrder).toBe(true);

      const withoutSignal = parser.extractAvailability(availabilityPage(''), 'OFFER123');
      expect(withoutSignal.isPreOrder).toBe(false);
    });

    it('C2450 pre-venda so por texto (sem botao) -> isPreOrder true', () => {
      const result = parser.extractAvailability(availabilityPage('Pré-venda'), 'OFFER123');
      expect(result.isPreOrder).toBe(true);
    });

    it('C2451 texto de disponibilidade desconhecido com offerId -> warn Unknown availability text', () => {
      const logger = spyLogger();
      parser.extractAvailability(availabilityPage('Texto inesperado'), 'OFFER123', logger);
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith('Unknown availability text', { text: 'Texto inesperado' });
    });
  });
});
