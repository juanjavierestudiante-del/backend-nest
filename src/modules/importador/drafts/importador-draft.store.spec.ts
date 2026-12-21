import { ConfigService } from '@nestjs/config';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { UnprocessableEntityException } from '@nestjs/common';
import os from 'node:os';
import path from 'node:path';
import {
  ImportadorDraftStore,
  nodeDraftFileSystem,
  type ImportadorDraftFileSystem,
} from './importador-draft.store.js';
import type { FichaSnapshot, StructuredProposal } from '../importador.types.js';
import { computeStructuredProposalFingerprint } from '../images/ficha-fingerprint.js';

async function getDeadPid(): Promise<number> {
  const child = spawn(process.execPath, ['-e', 'process.stdout.write(String(process.pid))']);
  return new Promise<number>((resolve, reject) => {
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => {
      output += chunk.toString('utf8');
    });
    child.on('error', reject);
    child.on('exit', () => resolve(Number(output)));
  });
}

function lockOwnerJson(pid: number, token: string): string {
  return JSON.stringify({ pid, token, startedAt: new Date().toISOString() });
}

async function expectNoTempFiles(dir: string): Promise<void> {
  const entries = await readdir(dir);
  expect(entries.filter((entry) => entry.endsWith('.tmp'))).toEqual([]);
}

function minimalProposal(): StructuredProposal {
  const now = new Date().toISOString();
  return {
    schemaVersion: '1.0',
    generatedAt: now,
    sourceMessageId: null,
    product: {
      name: 'Producto',
      shortDescription: null,
      editedName: null,
      editedShortDescription: null,
      brand: null,
      editedBrand: null,
      description: null,
      editedDescription: null,
      source: 'agent_inference',
      confidence: 'high',
      category: {
        name: null,
        slug: null,
        idCategoria: null,
        exists: false,
        status: 'needs_confirmation',
        mergeStatus: 'new',
        reason: null,
        dependency: null,
        source: 'agent_inference',
        pendingSuggestion: null,
      },
      reason: 'Prueba',
      status: 'proposed',
      mergeStatus: 'new',
      pendingSuggestion: null,
    },
    variantAxis: {
      attributeName: null,
      attributeExists: false,
      catalogAttributeId: null,
      noVariantsConfirmed: false,
      source: 'agent_inference',
      confidence: 'medium',
      reason: '',
      status: 'needs_confirmation',
      mergeStatus: 'new',
      pendingSuggestion: null,
    },
    attributes: [],
    variants: [],
    presentations: [],
    unknowns: [],
    validation: {
      valid: true,
      errors: [],
      warnings: [],
      checkedAt: now,
    },
  };
}

function validSnapshotFor(draftId: string): FichaSnapshot {
  const ficha = minimalProposal();
  const fingerprint = computeStructuredProposalFingerprint(ficha);
  return {
    id: 'snap_1',
    preparationId: draftId,
    version: 1,
    fingerprint,
    createdAt: new Date().toISOString(),
    approvedBy: { idUsuario: 1, email: 'admin@example.test' },
    status: 'approved',
    ficha,
    canonicalData: null,
  };
}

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
    await store?.onModuleDestroy().catch(() => undefined);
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

  it('persiste modo de trabajo, snapshots de producto y propuesta semilla', async () => {
    const now = new Date().toISOString();
    const snapshot = {
      idProducto: 42,
      nombre: 'Producto original',
      slug: 'producto-original',
      estado: 'Activo',
      descripcionCorta: null,
      descripcion: null,
      destacado: false,
      rating: null,
      metaTitulo: null,
      metaDescripcion: null,
      categoria: { idCategoria: 22, nombre: 'Categoría', slug: 'categoria', estado: 'Activo' },
      atributoPrincipal: null,
      atributos: [],
      variantes: [],
      presentaciones: [],
      listasPrecio: [],
      imagenes: [],
      capturadoEn: now,
    };
    const seed = minimalProposal();
    const draft = await store.create('Copia editable', 'Edita la descripción', {
      workMode: 'existing-copy',
      originalProduct: snapshot,
      structuredProposal: seed,
      decisionHistory: [
        {
          action: 'draft_created_from_existing_copy',
          section: 'product',
          entityId: '42',
          status: 'accepted',
          detail: 'Copia local',
        },
      ],
    });

    const loaded = await store.get(draft.id);
    expect(loaded.workMode).toBe('existing-copy');
    expect(loaded.originalProduct?.idProducto).toBe(42);
    expect(loaded.referenceProduct).toBeNull();
    expect(loaded.structuredProposal?.schemaVersion).toBe('1.0');
    expect(loaded.decisionHistory).toHaveLength(1);
    expect(loaded.decisionHistory[0].action).toBe('draft_created_from_existing_copy');

    await store.mutate(loaded.id, (target) => {
      target.structuredProposal!.product.name = 'Edición manual persistida';
      target.structuredProposal!.product.status = 'edited';
    });
    const reloaded = await store.get(draft.id);
    expect(reloaded.structuredProposal?.product.name).toBe('Edición manual persistida');
    expect(reloaded.structuredProposal?.product.status).toBe('edited');

    const summaries = await store.list();
    expect(summaries[0].workMode).toBe('existing-copy');
    expect(summaries[0].selectedProductName).toBe('Producto original');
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
    await store.mutate(draft.id, (current) => {
      current.structuredProposal = proposal;
      current.proposalMeta = {
        schemaVersion: proposal.schemaVersion,
        lastGeneratedAt: proposal.generatedAt,
        lastSourceMessageId: 'msg_1',
        lastError: null,
        lastWarnings: proposal.validation.warnings,
        attempts: 0,
      };
    });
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

  it('detecta una segunda instancia activa sobre el mismo directorio y libera el lock al cerrar', async () => {
    const second = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await expect(second.onModuleInit()).rejects.toBeInstanceOf(UnprocessableEntityException);
    await store.onModuleDestroy();
    await expect(second.onModuleInit()).resolves.toBeUndefined();
    await second.onModuleDestroy();
  });

  it('recupera el backup validado ante corrupción y distingue corrupción de inexistencia', async () => {
    const draft = await store.create('Original', 'Inicio');
    await store.update(draft.id, { name: 'Actualizado' }, draft.revision);
    const file = path.join(root, draft.id, 'draft.json');
    const backup = `${file}.bak`;
    await writeFile(file, '{corrupto', 'utf8');
    const recovered = await store.get(draft.id);
    expect(recovered.name).toBe('Original');
    await writeFile(backup, JSON.stringify({ id: draft.id, name: 'sin estructura' }), 'utf8');
    await expect(store.get(draft.id)).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('publica el lock completo y no elimina el lock válido de otro propietario', async () => {
    const lockFile = path.join(root, '.importador.lock');
    const owner = JSON.parse(await readFile(lockFile, 'utf8')) as {
      pid: number;
      token: string;
    };
    expect(owner.pid).toBe(process.pid);
    expect(owner.token).toMatch(/^[0-9a-f-]{36}$/);
    await expect(readdir(root)).resolves.not.toEqual(
      expect.arrayContaining([expect.stringMatching(/\.tmp$/)]),
    );

    const second = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await expect(second.onModuleInit()).rejects.toBeInstanceOf(UnprocessableEntityException);
    await second.onModuleDestroy();
    // El segundo propietario no tiene token válido y no puede borrar el lock ajeno.
    expect(JSON.parse(await readFile(lockFile, 'utf8'))).toMatchObject({
      pid: process.pid,
      token: owner.token,
    });
    await store.onModuleDestroy();
    await expect(stat(lockFile)).rejects.toThrow();
  });

  it('no elimina automáticamente un lock ilegible y falla de forma segura', async () => {
    const lockFile = path.join(root, '.importador.lock');
    await store.onModuleDestroy();
    await writeFile(lockFile, '{lock-ilegible', 'utf8');
    const restarted = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await expect(restarted.onModuleInit()).rejects.toThrow(/ilegible/i);
    expect(await readFile(lockFile, 'utf8')).toBe('{lock-ilegible');
    await rm(lockFile, { force: true });
    await restarted.onModuleDestroy();
  });

  it('recupera un lock huérfano válido cuyo PID ya no existe', async () => {
    const deadChild = spawn(process.execPath, ['-e', 'process.stdout.write(String(process.pid))']);
    const deadPid = await new Promise<number>((resolve, reject) => {
      let output = '';
      deadChild.stdout.on('data', (chunk: Buffer) => {
        output += chunk.toString('utf8');
      });
      deadChild.on('error', reject);
      deadChild.on('exit', () => resolve(Number(output)));
    });
    const lockFile = path.join(root, '.importador.lock');
    await store.onModuleDestroy();
    await writeFile(
      lockFile,
      JSON.stringify({ pid: deadPid, token: 'stale-token', startedAt: new Date().toISOString() }),
      'utf8',
    );
    const restarted = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await restarted.onModuleInit();
    const owner = JSON.parse(await readFile(lockFile, 'utf8')) as {
      pid: number;
      token: string;
    };
    expect(owner.pid).toBe(process.pid);
    expect(owner.token).not.toBe('stale-token');
    await restarted.onModuleDestroy();
  });

  it('dos procesos reales compiten por el lock y solo uno lo adquiere', async () => {
    const script = `
      import { ConfigService } from '@nestjs/config';
      import { ImportadorDraftStore } from './src/modules/importador/drafts/importador-draft.store.ts';
      const root = process.env.CHILD_ROOT;
      const name = process.env.CHILD_NAME;
      let store = null;
      const send = (message) => process.send && process.send(message);
      process.on('message', async (message) => {
        if (!message) return;
        if (message.type === 'acquire') {
          const candidate = new ImportadorDraftStore(
            new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
          );
          try {
            await candidate.onModuleInit();
            store = candidate;
            send({ type: 'acquired', name, pid: process.pid });
          } catch (error) {
            send({ type: 'rejected', name, error: String(error?.message ?? error) });
            process.exit(0);
          }
        } else if (message.type === 'release') {
          if (store) await store.onModuleDestroy();
          send({ type: 'released', name });
          process.exit(0);
        }
      });
      send({ type: 'ready', name });
    `;
    const children: ChildProcess[] = [];
    const childByName = new Map<string, ChildProcess>();
    const messages: Array<Record<string, unknown>> = [];
    const waiters: Array<(message: Record<string, unknown>) => boolean> = [];
    const waitFor = (predicate: (message: Record<string, unknown>) => boolean) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const existing = messages.find(predicate);
        if (existing) return resolve(existing);
        const timer = setTimeout(() => reject(new Error('timeout esperando mensaje hijo')), 15_000);
        waiters.push((message) => {
          if (!predicate(message)) return false;
          clearTimeout(timer);
          resolve(message);
          return true;
        });
      });
    const spawnChild = (name: string) => {
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', script],
        {
          cwd: process.cwd(),
          env: { ...process.env, CHILD_ROOT: root, CHILD_NAME: name },
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        },
      );
      child.on('message', (message) => {
        if (typeof message !== 'object' || message === null) return;
        const record = message as Record<string, unknown>;
        messages.push(record);
        for (const waiter of [...waiters]) {
          if (waiter(record)) waiters.splice(waiters.indexOf(waiter), 1);
        }
      });
      child.stderr?.on('data', () => undefined);
      children.push(child);
      childByName.set(name, child);
      return child;
    };
    try {
      await store.onModuleDestroy();
      spawnChild('A');
      spawnChild('B');
      await Promise.all([
        waitFor((message) => message.type === 'ready' && message.name === 'A'),
        waitFor((message) => message.type === 'ready' && message.name === 'B'),
      ]);
      for (const child of children) child.send({ type: 'acquire' });
      await Promise.all([
        waitFor(
          (message) =>
            (message.type === 'acquired' || message.type === 'rejected') &&
            message.name === 'A',
        ),
        waitFor(
          (message) =>
            (message.type === 'acquired' || message.type === 'rejected') &&
            message.name === 'B',
        ),
      ]);
      const acquired = messages.filter((message) => message.type === 'acquired');
      const rejected = messages.filter((message) => message.type === 'rejected');
      expect(acquired).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      const winner = acquired[0] as { name: string; pid: number };
      const lockFile = path.join(root, '.importador.lock');
      expect(JSON.parse(await readFile(lockFile, 'utf8'))).toMatchObject({
        pid: winner.pid,
      });
      const winnerChild = childByName.get(winner.name);
      if (!winnerChild) throw new Error('No se encontró el proceso ganador');
      winnerChild.send({ type: 'release' });
      await waitFor((message) => message.type === 'released');
      await expect(stat(lockFile)).rejects.toThrow();
      await expect(
        readdir(root),
      ).resolves.not.toEqual(expect.arrayContaining([expect.stringMatching(/\.tmp$/)]));
    } finally {
      for (const child of children) {
        if (!child.killed) child.kill('SIGKILL');
      }
    }
  });

  it('no deja temporales si falla la escritura o publicación del lock', async () => {
    await store.onModuleDestroy();
    const lockFile = path.join(root, '.importador.lock');
    await rm(lockFile, { force: true });
    const failingWriteFs: ImportadorDraftFileSystem = {
      ...nodeDraftFileSystem,
      open: async (filePath, flags, mode) => {
        if (filePath.includes('.importador.lock.') && flags === 'wx') {
          return {
            writeFile: async () => {
              throw Object.assign(new Error('ENOSPC lock'), { code: 'ENOSPC' });
            },
            sync: async () => undefined,
            close: async () => undefined,
          } as never;
        }
        return nodeDraftFileSystem.open(filePath, flags, mode);
      },
    };
    const writeStore = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
      failingWriteFs,
    );
    await expect(writeStore.onModuleInit()).rejects.toThrow(/ENOSPC lock/);
    await expect(
      readdir(root),
    ).resolves.not.toEqual(expect.arrayContaining([expect.stringMatching(/\.tmp$/)]));
    await expect(stat(lockFile)).rejects.toThrow();

    const failingLinkFs: ImportadorDraftFileSystem = {
      ...nodeDraftFileSystem,
      link: async () => {
        throw Object.assign(new Error('EIO link'), { code: 'EIO' });
      },
    };
    const linkStore = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
      failingLinkFs,
    );
    await expect(linkStore.onModuleInit()).rejects.toThrow(/EIO link/);
    await expect(
      readdir(root),
    ).resolves.not.toEqual(expect.arrayContaining([expect.stringMatching(/\.tmp$/)]));
  });

  it('rota solo un main válido al backup y preserva el backup único ante fallos de escritura/rename', async () => {
    let failMode: 'none' | 'write' | 'rename' = 'none';
    const draftFile = (id: string) => path.join(root, id, 'draft.json');
    const ioFs: ImportadorDraftFileSystem = {
      ...nodeDraftFileSystem,
      open: async (filePath, flags, mode) => {
        const isMainTemp =
          flags === 'w' &&
          /draft\.json\.[^/]+$/.test(filePath) &&
          !filePath.includes('draft.json.bak.');
        if (failMode === 'write' && isMainTemp) {
          throw Object.assign(new Error('ENOSPC main'), { code: 'ENOSPC' });
        }
        return nodeDraftFileSystem.open(filePath, flags, mode);
      },
      rename: async (oldPath, newPath) => {
        if (
          failMode === 'rename' &&
          /draft\.json$/.test(newPath) &&
          newPath.endsWith('draft.json')
        ) {
          throw Object.assign(new Error('EIO rename main'), { code: 'EIO' });
        }
        return nodeDraftFileSystem.rename(oldPath, newPath);
      },
    };
    await store.onModuleDestroy();
    await rm(path.join(root, '.importador.lock'), { force: true });
    const ioStore = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
      ioFs,
    );
    await ioStore.onModuleInit();
    try {
      const draft = await ioStore.create('Original', 'Inicio');
      await ioStore.update(draft.id, { name: 'Backup válido' }, draft.revision);
      const mainFile = draftFile(draft.id);
      const backupFile = `${mainFile}.bak`;
      expect(JSON.parse(await readFile(backupFile, 'utf8')).name).toBe('Original');
      await ioStore.update(draft.id, { name: 'Main actual' }, draft.revision + 1);
      expect(JSON.parse(await readFile(backupFile, 'utf8')).name).toBe('Backup válido');

      // Corromper el main y recuperar desde backup; probar fallo de escritura y de rename.
      for (const mode of ['write', 'rename'] as const) {
        await writeFile(mainFile, '{"id":"corrupto"}', 'utf8');
        const backupBefore = await readFile(backupFile, 'utf8');
        failMode = mode;
        const current = await ioStore.get(draft.id);
        expect(current.name).toBe('Backup válido');
        await expect(
          ioStore.update(draft.id, { name: `No persistir ${mode}` }, current.revision),
        ).rejects.toThrow(/ENOSPC main|EIO rename main/);
        expect(await readFile(backupFile, 'utf8')).toBe(backupBefore);
        expect(await readFile(mainFile, 'utf8')).toBe('{"id":"corrupto"}');
        expect(
          (await readdir(path.join(root, draft.id))).some((name) => name.endsWith('.tmp')),
        ).toBe(false);
        failMode = 'none';
        const stillRecoverable = await ioStore.get(draft.id);
        expect(stillRecoverable.name).toBe('Backup válido');
      }

      // Reinicio: el backup sigue siendo recuperable tras los fallos.
      await ioStore.onModuleDestroy();
      const restarted = new ImportadorDraftStore(
        new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
        ioFs,
      );
      await restarted.onModuleInit();
      const recovered = await restarted.get(draft.id);
      expect(recovered.name).toBe('Backup válido');
      const backupBeforeSuccess = await readFile(backupFile, 'utf8');
      const updated = await restarted.update(
        draft.id,
        { name: 'Nuevo main válido' },
        recovered.revision,
      );
      expect(updated.name).toBe('Nuevo main válido');
      expect(JSON.parse(await readFile(mainFile, 'utf8')).name).toBe('Nuevo main válido');
      // Al ser el main original inválido, el backup válido no se rotó ni sobrescribió.
      expect(await readFile(backupFile, 'utf8')).toBe(backupBeforeSuccess);
      await restarted.onModuleDestroy();
    } finally {
      await ioStore.onModuleDestroy().catch(() => undefined);
    }
  });

  it('no rota al backup un principal con snapshots de integridad inválida', async () => {
    const draft = await store.create('Original', 'Inicio');
    await store.update(draft.id, { name: 'V1 válida' }, draft.revision);
    await store.mutate(draft.id, (current) => {
      current.approvedSnapshots.push({
        id: 'snap_corrupto',
        preparationId: current.id,
        version: 1,
        fingerprint: `sha256:${'a'.repeat(64)}`,
        createdAt: new Date().toISOString(),
        approvedBy: { idUsuario: 1, email: 'admin@example.test' },
        status: 'approved',
        ficha: { schemaVersion: '1.0' } as never,
        canonicalData: null,
      });
    });
    const draftFile = path.join(root, draft.id, 'draft.json');
    const backupFile = `${draftFile}.bak`;
    const backupBefore = await readFile(backupFile, 'utf8');
    expect(JSON.parse(backupBefore).name).toBe('V1 válida');
    const currentRevision = (await store.get(draft.id)).revision;
    const next = await store.update(draft.id, { name: 'V2 con evidencia' }, currentRevision);
    expect(next.name).toBe('V2 con evidencia');
    expect(await readFile(backupFile, 'utf8')).toBe(backupBefore);
    expect(JSON.parse(await readFile(draftFile, 'utf8')).approvedSnapshots).toHaveLength(1);
  });

  const snapshotCorruptionCases: Array<{
    label: string;
    corrupt: (snapshot: FichaSnapshot) => void;
  }> = [
    {
      label: 'id ausente',
      corrupt: (snapshot) => {
        delete (snapshot as Partial<FichaSnapshot>).id;
      },
    },
    {
      label: 'id inválido',
      corrupt: (snapshot) => {
        snapshot.id = '   ';
      },
    },
    {
      label: 'version inválida',
      corrupt: (snapshot) => {
        snapshot.version = 0;
      },
    },
    {
      label: 'createdAt inválido',
      corrupt: (snapshot) => {
        snapshot.createdAt = '';
      },
    },
    {
      label: 'approvedBy inválido',
      corrupt: (snapshot) => {
        snapshot.approvedBy = { idUsuario: 1, email: '' };
      },
    },
    {
      label: 'schemaVersion inválido',
      corrupt: (snapshot) => {
        (snapshot.ficha as { schemaVersion: string }).schemaVersion = '2.0';
      },
    },
    {
      label: 'preparationId vacío',
      corrupt: (snapshot) => {
        snapshot.preparationId = '   ';
      },
    },
    {
      label: 'preparationId inválido',
      corrupt: (snapshot) => {
        (snapshot as unknown as { preparationId: unknown }).preparationId = 42;
      },
    },
  ];

  it.each(snapshotCorruptionCases)(
    'no rota el backup si el snapshot tiene $label aunque el fingerprint coincida',
    async ({ corrupt }) => {
      const draft = await store.create('Original', 'Inicio');
      await store.update(draft.id, { name: 'V1 válida' }, draft.revision);
      await store.mutate(draft.id, (current) => {
        const snapshot = validSnapshotFor(draft.id);
        corrupt(snapshot);
        current.approvedSnapshots.push(snapshot);
      });
      const draftFile = path.join(root, draft.id, 'draft.json');
      const backupFile = `${draftFile}.bak`;
      const backupBefore = await readFile(backupFile);
      expect(JSON.parse(backupBefore.toString('utf8')).approvedSnapshots).toEqual([]);

      const current = await store.get(draft.id);
      const next = await store.update(draft.id, { name: 'V2 con evidencia' }, current.revision);
      expect(next.name).toBe('V2 con evidencia');
      expect(await readFile(backupFile)).toEqual(backupBefore);
      expect(
        JSON.parse((await readFile(draftFile)).toString('utf8')).approvedSnapshots,
      ).toHaveLength(1);
    },
  );

  it('no rota el backup si el snapshot pertenece a otro borrador y conserva la recuperación desde el backup válido', async () => {
    const draft = await store.create('Original', 'Inicio');
    await store.update(draft.id, { name: 'V1 válida' }, draft.revision);
    await store.mutate(draft.id, (current) => {
      const snapshot = validSnapshotFor(draft.id);
      snapshot.preparationId = 'imp_00000000-0000-4000-8000-000000000001';
      current.approvedSnapshots.push(snapshot);
    });
    const draftFile = path.join(root, draft.id, 'draft.json');
    const backupFile = `${draftFile}.bak`;
    const backupBefore = await readFile(backupFile);
    const backupJson = JSON.parse(backupBefore.toString('utf8')) as {
      name: string;
      approvedSnapshots: FichaSnapshot[];
    };
    expect(backupJson.name).toBe('V1 válida');
    expect(backupJson.approvedSnapshots).toEqual([]);

    const current = await store.get(draft.id);
    const next = await store.update(
      draft.id,
      { name: 'V2 con snapshot ajeno' },
      current.revision,
    );
    expect(next.name).toBe('V2 con snapshot ajeno');
    expect(next.approvedSnapshots).toHaveLength(1);
    expect(next.approvedSnapshots[0].preparationId).not.toBe(draft.id);
    expect(await readFile(backupFile)).toEqual(backupBefore);
    expect(
      JSON.parse((await readFile(draftFile)).toString('utf8')).approvedSnapshots,
    ).toHaveLength(1);

    await writeFile(draftFile, '{corrupto', 'utf8');
    const recovered = await store.get(draft.id);
    expect(recovered.name).toBe('V1 válida');
    expect(recovered.approvedSnapshots).toEqual([]);
  });

  it('permite rotar el backup cuando el snapshot pasa la validación canónica completa', async () => {
    const draft = await store.create('Original', 'Inicio');
    await store.update(draft.id, { name: 'V1 válida' }, draft.revision);
    await store.mutate(draft.id, (current) => {
      current.approvedSnapshots.push(validSnapshotFor(draft.id));
    });
    const draftFile = path.join(root, draft.id, 'draft.json');
    const backupFile = `${draftFile}.bak`;

    const current = await store.get(draft.id);
    const next = await store.update(draft.id, { name: 'V2 válida' }, current.revision);
    expect(next.name).toBe('V2 válida');
    const backup = JSON.parse(await readFile(backupFile, 'utf8')) as {
      name: string;
      approvedSnapshots: FichaSnapshot[];
    };
    expect(backup.name).toBe('V1 válida');
    expect(backup.approvedSnapshots).toHaveLength(1);
    expect(backup.approvedSnapshots[0].id).toBe('snap_1');
    expect(JSON.parse(await readFile(draftFile, 'utf8')).name).toBe('V2 válida');
  });

  it('conserva y recupera el backup con snapshot íntegro si falla la escritura del nuevo main', async () => {
    const draft = await store.create('Original', 'Inicio');
    await store.update(draft.id, { name: 'V1 válida' }, draft.revision);
    await store.mutate(draft.id, (current) => {
      current.approvedSnapshots.push(validSnapshotFor(draft.id));
    });
    const secondRevision = (await store.get(draft.id)).revision;
    await store.update(draft.id, { name: 'V2 válida' }, secondRevision);
    const draftDir = path.join(root, draft.id);
    const draftFile = path.join(draftDir, 'draft.json');
    const backupFile = `${draftFile}.bak`;
    const backupBefore = await readFile(backupFile, 'utf8');
    expect(JSON.parse(backupBefore).approvedSnapshots).toHaveLength(1);

    await store.onModuleDestroy();
    await writeFile(draftFile, '{corrupto', 'utf8');
    const failingFs: ImportadorDraftFileSystem = {
      ...nodeDraftFileSystem,
      open: async (filePath, flags, mode) => {
        const isMainTemp =
          flags === 'w' &&
          /draft\.json\.[^/]+$/.test(filePath) &&
          !filePath.includes('draft.json.bak.');
        if (isMainTemp) {
          throw Object.assign(new Error('ENOSPC main'), { code: 'ENOSPC' });
        }
        return nodeDraftFileSystem.open(filePath, flags, mode);
      },
    };
    const failingStore = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
      failingFs,
    );
    await failingStore.onModuleInit();
    try {
      const recovered = await failingStore.get(draft.id);
      expect(recovered.name).toBe('V1 válida');
      expect(recovered.approvedSnapshots).toHaveLength(1);
      await expect(
        failingStore.update(draft.id, { name: 'No persistir' }, recovered.revision),
      ).rejects.toThrow(/ENOSPC main/);
      expect(await readFile(backupFile, 'utf8')).toBe(backupBefore);
      expect(await readFile(draftFile, 'utf8')).toBe('{corrupto');
      await expectNoTempFiles(draftDir);
    } finally {
      await failingStore.onModuleDestroy().catch(() => undefined);
    }

    const restarted = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await restarted.onModuleInit();
    try {
      const recovered = await restarted.get(draft.id);
      expect(recovered.name).toBe('V1 válida');
      expect(recovered.approvedSnapshots).toHaveLength(1);
      expect(JSON.parse(await readFile(backupFile, 'utf8')).approvedSnapshots).toHaveLength(1);
    } finally {
      await restarted.onModuleDestroy();
    }
  });

  it('recupera un lock auxiliar .reap válido cuyo PID ya no existe', async () => {
    const deadPid = await getDeadPid();
    const lockFile = path.join(root, '.importador.lock');
    const reapFile = `${lockFile}.reap`;
    await store.onModuleDestroy();
    await writeFile(lockFile, lockOwnerJson(deadPid, 'stale-main'), 'utf8');
    await writeFile(reapFile, lockOwnerJson(deadPid, 'stale-reap'), 'utf8');

    const restarted = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await restarted.onModuleInit();
    try {
      const owner = JSON.parse(await readFile(lockFile, 'utf8')) as {
        pid: number;
        token: string;
      };
      expect(owner.pid).toBe(process.pid);
      expect(owner.token).not.toBe('stale-main');
      await expect(stat(reapFile)).rejects.toThrow();
      expect((await readdir(root)).filter((entry) => entry.includes('.reap.claim.'))).toEqual(
        [],
      );
      await expectNoTempFiles(root);
    } finally {
      await restarted.onModuleDestroy();
    }
  });

  it('rechaza recuperar un .reap cuyo PID sigue vivo sin eliminarlo', async () => {
    const deadPid = await getDeadPid();
    const lockFile = path.join(root, '.importador.lock');
    const reapFile = `${lockFile}.reap`;
    await store.onModuleDestroy();
    const staleMain = lockOwnerJson(deadPid, 'stale-main');
    const liveReap = lockOwnerJson(process.pid, 'live-reap');
    await writeFile(lockFile, staleMain, 'utf8');
    await writeFile(reapFile, liveReap, 'utf8');

    const restarted = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await expect(restarted.onModuleInit()).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    await restarted.onModuleDestroy();
    expect(await readFile(reapFile, 'utf8')).toBe(liveReap);
    expect(await readFile(lockFile, 'utf8')).toBe(staleMain);
    await expectNoTempFiles(root);
  });

  it('rechaza un .reap ilegible sin eliminarlo ni crear reservas', async () => {
    const deadPid = await getDeadPid();
    const lockFile = path.join(root, '.importador.lock');
    const reapFile = `${lockFile}.reap`;
    await store.onModuleDestroy();
    const staleMain = lockOwnerJson(deadPid, 'stale-main');
    const invalidReap = '{lock-ilegible';
    await writeFile(lockFile, staleMain, 'utf8');
    await writeFile(reapFile, invalidReap, 'utf8');

    const restarted = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await expect(restarted.onModuleInit()).rejects.toThrow(/ilegible/i);
    await restarted.onModuleDestroy();
    expect(await readFile(reapFile, 'utf8')).toBe(invalidReap);
    expect(await readFile(lockFile, 'utf8')).toBe(staleMain);
    expect((await readdir(root)).filter((entry) => entry.includes('.reap.claim.'))).toEqual(
      [],
    );
    await expectNoTempFiles(root);
  });

  it('no elimina .reap si cambió entre la lectura y la confirmación', async () => {
    const deadPid = await getDeadPid();
    const lockFile = path.join(root, '.importador.lock');
    const reapFile = `${lockFile}.reap`;
    await store.onModuleDestroy();
    const staleMain = lockOwnerJson(deadPid, 'stale-main');
    const liveReap = lockOwnerJson(process.pid, 'live-reap');
    await writeFile(lockFile, staleMain, 'utf8');
    await writeFile(reapFile, lockOwnerJson(deadPid, 'stale-reap'), 'utf8');

    let reapReads = 0;
    const removed: string[] = [];
    const changingFs: ImportadorDraftFileSystem = {
      ...nodeDraftFileSystem,
      readFile: async (filePath, encoding) => {
        const content = await nodeDraftFileSystem.readFile(filePath, encoding);
        if (filePath === reapFile) {
          reapReads += 1;
          if (reapReads === 1) await writeFile(reapFile, liveReap, 'utf8');
        }
        return content;
      },
      rm: async (targetPath, options) => {
        removed.push(targetPath);
        return nodeDraftFileSystem.rm(targetPath, options);
      },
    };
    const restarted = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
      changingFs,
    );
    await expect(restarted.onModuleInit()).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    await restarted.onModuleDestroy();
    expect(removed).not.toContain(reapFile);
    expect(await readFile(reapFile, 'utf8')).toBe(liveReap);
    expect(await readFile(lockFile, 'utf8')).toBe(staleMain);
    expect(reapReads).toBeGreaterThanOrEqual(2);
    await expectNoTempFiles(root);
  });

  it('dos procesos reales compiten por recuperar el mismo .reap y solo uno adquiere el directorio', async () => {
    const deadPid = await getDeadPid();
    const lockFile = path.join(root, '.importador.lock');
    const reapFile = `${lockFile}.reap`;
    await store.onModuleDestroy();
    await writeFile(lockFile, lockOwnerJson(deadPid, 'stale-main'), 'utf8');
    await writeFile(reapFile, lockOwnerJson(deadPid, 'stale-reap'), 'utf8');

    const script = `
      import { ConfigService } from '@nestjs/config';
      import { ImportadorDraftStore } from './src/modules/importador/drafts/importador-draft.store.ts';
      const root = process.env.CHILD_ROOT;
      const name = process.env.CHILD_NAME;
      let store = null;
      const send = (message) => process.send && process.send(message);
      process.on('message', async (message) => {
        if (!message) return;
        if (message.type === 'acquire') {
          const candidate = new ImportadorDraftStore(
            new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
          );
          try {
            await candidate.onModuleInit();
            store = candidate;
            send({ type: 'acquired', name, pid: process.pid });
          } catch (error) {
            send({ type: 'rejected', name, error: String(error?.message ?? error) });
            process.exit(0);
          }
        } else if (message.type === 'release') {
          if (store) await store.onModuleDestroy();
          send({ type: 'released', name });
          process.exit(0);
        }
      });
      send({ type: 'ready', name });
    `;
    const children: ChildProcess[] = [];
    const childByName = new Map<string, ChildProcess>();
    const messages: Array<Record<string, unknown>> = [];
    const waiters: Array<(message: Record<string, unknown>) => boolean> = [];
    const waitFor = (predicate: (message: Record<string, unknown>) => boolean) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const existing = messages.find(predicate);
        if (existing) return resolve(existing);
        const timer = setTimeout(
          () => reject(new Error('timeout esperando mensaje hijo')),
          15_000,
        );
        waiters.push((message) => {
          if (!predicate(message)) return false;
          clearTimeout(timer);
          resolve(message);
          return true;
        });
      });
    const spawnChild = (name: string) => {
      const child = spawn(
        process.execPath,
        ['--import', 'tsx', '--input-type=module', '-e', script],
        {
          cwd: process.cwd(),
          env: { ...process.env, CHILD_ROOT: root, CHILD_NAME: name },
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        },
      );
      child.on('message', (message) => {
        if (typeof message !== 'object' || message === null) return;
        const record = message as Record<string, unknown>;
        messages.push(record);
        for (const waiter of [...waiters]) {
          if (waiter(record)) waiters.splice(waiters.indexOf(waiter), 1);
        }
      });
      child.stderr?.on('data', () => undefined);
      children.push(child);
      childByName.set(name, child);
      return child;
    };
    try {
      spawnChild('A');
      spawnChild('B');
      await Promise.all([
        waitFor((message) => message.type === 'ready' && message.name === 'A'),
        waitFor((message) => message.type === 'ready' && message.name === 'B'),
      ]);
      for (const child of children) child.send({ type: 'acquire' });
      await Promise.all([
        waitFor(
          (message) =>
            (message.type === 'acquired' || message.type === 'rejected') &&
            message.name === 'A',
        ),
        waitFor(
          (message) =>
            (message.type === 'acquired' || message.type === 'rejected') &&
            message.name === 'B',
        ),
      ]);
      const acquired = messages.filter((message) => message.type === 'acquired');
      const rejected = messages.filter((message) => message.type === 'rejected');
      expect(acquired).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      const winner = acquired[0] as { name: string; pid: number };
      expect(JSON.parse(await readFile(lockFile, 'utf8'))).toMatchObject({
        pid: winner.pid,
      });
      await expect(stat(reapFile)).rejects.toThrow();
      expect((await readdir(root)).filter((entry) => entry.includes('.reap.claim.'))).toEqual(
        [],
      );
      await expectNoTempFiles(root);
      const winnerChild = childByName.get(winner.name);
      if (!winnerChild) throw new Error('No se encontró el proceso ganador');
      winnerChild.send({ type: 'release' });
      await waitFor((message) => message.type === 'released');
      await expect(stat(lockFile)).rejects.toThrow();
    } finally {
      for (const child of children) {
        if (!child.killed) child.kill('SIGKILL');
      }
    }
  });

  it('recupera tras una caída simulada durante la recuperación de .reap', async () => {
    const deadPid = await getDeadPid();
    const lockFile = path.join(root, '.importador.lock');
    const reapFile = `${lockFile}.reap`;
    await store.onModuleDestroy();
    await writeFile(lockFile, lockOwnerJson(deadPid, 'stale-main'), 'utf8');
    await writeFile(reapFile, lockOwnerJson(deadPid, 'stale-reap'), 'utf8');

    const script = `
      import { ConfigService } from '@nestjs/config';
      import { ImportadorDraftStore, nodeDraftFileSystem } from './src/modules/importador/drafts/importador-draft.store.ts';
      const root = process.env.CHILD_ROOT;
      const reapFile = root + '/.importador.lock.reap';
      let reapReads = 0;
      const fs = {
        ...nodeDraftFileSystem,
        readFile: async (filePath, encoding) => {
          if (filePath === reapFile) {
            reapReads += 1;
            if (reapReads >= 2) process.exit(17);
          }
          return nodeDraftFileSystem.readFile(filePath, encoding);
        },
      };
      const store = new ImportadorDraftStore(
        new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
        fs,
      );
      store.onModuleInit().then(
        () => process.exit(0),
        (error) => {
          console.error(error);
          process.exit(1);
        },
      );
    `;
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', '--input-type=module', '-e', script],
      {
        cwd: process.cwd(),
        env: { ...process.env, CHILD_ROOT: root },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    child.stderr?.on('data', () => undefined);
    const exitCode = await new Promise<number | null>((resolve, reject) => {
      child.on('error', reject);
      child.on('exit', (code) => resolve(code));
    });
    expect(exitCode).toBe(17);
    expect((await readdir(root)).some((entry) => entry.includes('.reap.claim.'))).toBe(true);
    await expectNoTempFiles(root);

    const restarted = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await restarted.onModuleInit();
    try {
      const owner = JSON.parse(await readFile(lockFile, 'utf8')) as { pid: number };
      expect(owner.pid).toBe(process.pid);
      await expect(stat(reapFile)).rejects.toThrow();
      await expectNoTempFiles(root);
    } finally {
      await restarted.onModuleDestroy();
    }
  });
});
