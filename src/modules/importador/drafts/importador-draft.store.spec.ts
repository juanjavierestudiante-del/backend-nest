import { ConfigService } from '@nestjs/config';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ImportadorDraftStore } from './importador-draft.store.js';

describe('ImportadorDraftStore', () => {
  let root: string;
  let store: ImportadorDraftStore;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'trinity-importador-'));
    store = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await store.onModuleInit();
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('no crea el directorio cuando el importador está deshabilitado', async () => {
    const disabledRoot = path.join(root, 'disabled');
    const disabled = new ImportadorDraftStore(
      new ConfigService({
        IMPORTADOR_DATA_DIR: disabledRoot,
        IMPORTADOR_ENABLED: false,
      }),
    );
    await disabled.onModuleInit();
    await expect(stat(disabledRoot)).rejects.toThrow();
  });

  it('crea, lista y recupera un borrador desde disco', async () => {
    const draft = await store.create('Vasos descartables', 'Quiero completar este producto.');
    expect(draft.id).toMatch(/^imp_/);
    expect(draft.status).toBe('idle');

    const listed = await store.list();
    expect(listed).toHaveLength(1);
    expect(listed[0].name).toBe('Vasos descartables');

    const loaded = await store.get(draft.id);
    expect(loaded.initialMessage).toBe('Quiero completar este producto.');
    expect(loaded.messages).toEqual([]);
  });

  it('guarda con revisión y rechaza una revisión vieja', async () => {
    const draft = await store.create('Producto', 'Inicio');
    const updated = await store.update(draft.id, { name: 'Producto editado' }, draft.revision);
    expect(updated.name).toBe('Producto editado');
    expect(updated.revision).toBe(draft.revision + 1);

    await expect(store.update(draft.id, { name: 'Otra vez' }, draft.revision)).rejects.toThrow(
      /revisión/i,
    );
  });

  it('guarda adjuntos como archivos y no dentro del JSON', async () => {
    const draft = await store.create('Producto', 'Inicio');
    const buffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const attachment = await store.addAttachment(draft.id, {
      originalName: 'foto.png',
      mime: 'image/png',
      size: buffer.length,
      buffer,
    });

    const loaded = await store.get(draft.id);
    expect(loaded.attachments).toHaveLength(1);
    expect(JSON.stringify(loaded)).not.toContain('iVBOR');
    expect(loaded.attachments[0].storedName).toMatch(/^att_.*\.png$/);

    const file = await store.getAttachment(draft.id, attachment.id);
    const info = await stat(file.filePath);
    expect(info.size).toBe(buffer.length);

    await store.removeAttachment(draft.id, attachment.id);
    expect((await store.get(draft.id)).attachments).toHaveLength(0);
  });

  it('agrega mensajes y propuestas sin perder el estado', async () => {
    const draft = await store.create('Producto', 'Inicio');
    await store.appendMessage(draft.id, {
      role: 'user',
      text: 'Hola',
      attachmentIds: [],
    });
    await store.addProposal(draft.id, { text: 'Propuesta de atributos' });

    const loaded = await store.get(draft.id);
    expect(loaded.messages).toHaveLength(1);
    expect(loaded.messages[0].role).toBe('user');
    expect(loaded.proposals).toHaveLength(1);
    expect(loaded.revision).toBeGreaterThan(draft.revision);
  });

  it('recupera un borrador que quedó pensando tras un reinicio', async () => {
    const draft = await store.create('Producto', 'Inicio');
    await store.setStatus(draft.id, 'thinking', 'run_1', null);

    const recovered = await store.recoverInterrupted();
    expect(recovered).toBe(1);

    const loaded = await store.get(draft.id);
    expect(loaded.status).toBe('error');
    expect(loaded.activeRunId).toBeNull();
    expect(loaded.lastError).toMatch(/interrumpió/i);
  });

  it('persiste la propuesta estructurada y las decisiones del usuario', async () => {
    const draft = await store.create('Producto', 'Inicio');
    const now = new Date().toISOString();
    const proposal = {
      schemaVersion: '1.0' as const,
      generatedAt: now,
      sourceMessageId: null,
      product: {
        name: 'Producto',
        shortDescription: null,
        editedName: null,
        editedShortDescription: null,
        category: {
          name: null,
          slug: null,
          idCategoria: null,
          exists: false,
          status: 'needs_confirmation' as const,
          mergeStatus: 'new' as const,
          reason: null,
          dependency: null,
        },
        reason: 'Prueba',
        status: 'needs_confirmation' as const,
        mergeStatus: 'new' as const,
        pendingSuggestion: null,
      },
      variantAxis: {
        attributeName: null,
        attributeExists: false,
        catalogAttributeId: null,
        reason: '',
        status: 'needs_confirmation' as const,
        mergeStatus: 'new' as const,
      },
      attributes: [],
      variants: [],
      presentations: [],
      unknowns: [],
      validation: { valid: true, errors: [], warnings: [], checkedAt: now },
    };
    await store.setStructuredProposal(draft.id, proposal, 'msg_1');
    await store.updateStructuredProposal(draft.id, (current) => {
      current.product.status = 'accepted';
      current.product.editedName = 'Producto confirmado';
    });

    const loaded = await store.get(draft.id);
    expect(loaded.structuredProposal?.product.status).toBe('accepted');
    expect(loaded.structuredProposal?.product.editedName).toBe('Producto confirmado');
    expect(loaded.proposalMeta.lastGeneratedAt).toBe(now);
    expect(loaded.proposalMeta.attempts).toBe(0);
  });

  it('elimina el borrador y sus archivos', async () => {
    const draft = await store.create('Producto', 'Inicio');
    await store.delete(draft.id);
    await expect(store.get(draft.id)).rejects.toThrow(/no encontrado/i);
    await expect(stat(path.join(root, draft.id))).rejects.toThrow();
  });
});
