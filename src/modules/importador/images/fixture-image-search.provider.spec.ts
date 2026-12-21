import {
  FixtureImageSearchProvider,
  fixtureCandidateStableId,
  tokenizeFixtureText,
} from './fixture-image-search.provider.js';
import { ImageSearchCapabilityError, ImageSearchQueryError } from './image-search.provider.js';

describe('FixtureImageSearchProvider', () => {
  const provider = new FixtureImageSearchProvider();

  it('declara solo capacidades reales de texto y licencia no verificada', () => {
    const caps = provider.getCapabilities();
    expect(caps).toEqual({
      text: true,
      textMatch: { allTerms: true, anyTerms: true },
      visualReference: false,
      visualSimilarity: { exact: false, broad: false },
      combined: { native: false },
      licenseMetadataCompleteness: 'full',
      licenseVerification: 'not_verified',
    });
    caps.textMatch.allTerms = false;
    caps.visualSimilarity.exact = true;
    caps.combined.native = true;
    expect(provider.getCapabilities()).toEqual({
      text: true,
      textMatch: { allTerms: true, anyTerms: true },
      visualReference: false,
      visualSimilarity: { exact: false, broad: false },
      combined: { native: false },
      licenseMetadataCompleteness: 'full',
      licenseVerification: 'not_verified',
    });
  });

  it('normaliza tokens: tildes, mayúsculas, puntuación, espacios y duplicados', () => {
    expect(tokenizeFixtureText('  GLOBO, Estrella!!  globo   DORADO  ')).toEqual([
      'globo',
      'estrella',
      'dorado',
    ]);
    expect(tokenizeFixtureText('¡Glóbos—estrella...dorado!')).toEqual([
      'globos',
      'estrella',
      'dorado',
    ]);
    expect(tokenizeFixtureText('   ,.;:!?¡¿—  ')).toEqual([]);
  });

  it('all_terms exige todos los tokens y any_terms acepta cualquiera', async () => {
    const all = await provider.search({
      mode: 'text',
      textMatch: 'all_terms',
      text: 'globo dorado',
    });
    expect(all.executionMode).toBe('text_only');
    expect(all.candidates.map((item) => item.providerResultId)).toEqual([
      'fixture-globo-dorado',
    ]);

    const any = await provider.search({
      mode: 'text',
      textMatch: 'any_terms',
      text: 'globo dorado',
    });
    expect(any.candidates.map((item) => item.providerResultId)).toEqual([
      'fixture-globo-dorado',
      'fixture-globo-plateado',
      'fixture-globo-rojo',
    ]);

    const accentsAndCase = await provider.search({
      mode: 'text',
      textMatch: 'all_terms',
      text: 'ESTRÉLLA  dorado!!! dorado',
    });
    expect(accentsAndCase.candidates.map((item) => item.providerResultId)).toEqual([
      'fixture-globo-dorado',
    ]);
  });

  it('ordena por providerResultId antes de aplicar maxResults', async () => {
    const all = await provider.search({
      mode: 'text',
      textMatch: 'any_terms',
      text: 'globo',
      maxResults: 2,
    });
    expect(all.candidates.map((item) => item.providerResultId)).toEqual([
      'fixture-globo-dorado',
      'fixture-globo-plateado',
    ]);
    const one = await provider.search({
      mode: 'text',
      textMatch: 'any_terms',
      text: 'globo',
      maxResults: 1,
    });
    expect(one.candidates.map((item) => item.providerResultId)).toEqual([
      'fixture-globo-dorado',
    ]);
  });

  it('rechaza consulta textual vacía tras normalización y límites inválidos', async () => {
    await expect(
      provider.search({ mode: 'text', textMatch: 'all_terms', text: '   ' }),
    ).rejects.toBeInstanceOf(ImageSearchQueryError);
    await expect(
      provider.search({ mode: 'text', textMatch: 'any_terms', text: '¡,.;!' }),
    ).rejects.toBeInstanceOf(ImageSearchQueryError);
    await expect(
      provider.search({ mode: 'text', textMatch: 'all_terms', text: 'globo', maxResults: 0 }),
    ).rejects.toBeInstanceOf(ImageSearchQueryError);
    await expect(
      provider.search({ mode: 'text', textMatch: 'all_terms', text: 'globo', maxResults: 51 }),
    ).rejects.toBeInstanceOf(ImageSearchQueryError);
  });

  it('rechaza visual y combined sin convertirlos en texto', async () => {
    await expect(
      provider.search({
        mode: 'visual',
        visualSimilarity: 'broad',
        referenceImage: { referenceId: 'ref_1', mime: 'image/jpeg' },
      }),
    ).rejects.toBeInstanceOf(ImageSearchCapabilityError);
    await expect(
      provider.search({
        mode: 'combined',
        text: 'globo',
        textMatch: 'all_terms',
        visualSimilarity: 'exact',
        combinedStrategy: 'native',
        referenceImage: { referenceId: 'ref_1', mime: 'image/jpeg' },
      }),
    ).rejects.toBeInstanceOf(ImageSearchCapabilityError);
    await expect(
      provider.search({
        mode: 'combined',
        text: 'globo',
        textMatch: 'all_terms',
        visualSimilarity: 'exact',
        combinedStrategy: 'fused',
        referenceImage: { referenceId: 'ref_1', mime: 'image/jpeg' },
      }),
    ).rejects.toBeInstanceOf(ImageSearchCapabilityError);
  });

  it('rechaza combinaciones incoherentes de campos en modo texto', async () => {
    await expect(
      provider.search({
        mode: 'text',
        text: 'globo',
        textMatch: 'all_terms',
        visualSimilarity: 'exact',
      }),
    ).rejects.toBeInstanceOf(ImageSearchQueryError);
    await expect(
      provider.search({
        mode: 'text',
        text: 'globo',
        textMatch: 'all_terms',
        referenceImage: { referenceId: 'ref_1', mime: 'image/jpeg' },
      }),
    ).rejects.toBeInstanceOf(ImageSearchQueryError);
    await expect(
      provider.search({
        mode: 'text',
        text: 'globo',
        textMatch: 'all_terms',
        combinedStrategy: 'native',
      }),
    ).rejects.toBeInstanceOf(ImageSearchQueryError);
    await expect(
      provider.search({
        mode: 'text',
        text: 'globo',
        textMatch: 'exact' as never,
      }),
    ).rejects.toBeInstanceOf(ImageSearchQueryError);
  });

  it('devuelve clones aislados con licencia no verificada', async () => {
    const first = await provider.search({
      mode: 'text',
      textMatch: 'all_terms',
      text: 'globo',
      maxResults: 1,
    });
    expect(first.candidates[0].license.verification).toBe('not_verified');
    expect(first.candidates[0].license.status).toBe('commercial');
    expect(first.candidates[0].previewImageUrl).toBeNull();
    first.candidates[0].license.status = 'unknown';
    first.candidates[0].match.labels.push('mutado');
    const second = await provider.search({
      mode: 'text',
      textMatch: 'all_terms',
      text: 'globo',
      maxResults: 1,
    });
    expect(second.candidates[0].license.status).toBe('commercial');
    expect(second.candidates[0].match.labels).not.toContain('mutado');
    expect(second.candidates[0].previewImageUrl).toBeNull();
  });

  it('genera IDs estables para candidatos de fixture', () => {
    expect(fixtureCandidateStableId('fixture', 'globo-rojo')).toBe(
      fixtureCandidateStableId('fixture', 'globo-rojo'),
    );
    expect(fixtureCandidateStableId('fixture', 'globo-rojo')).not.toBe(
      fixtureCandidateStableId('fixture', 'globo-dorado'),
    );
  });
});
