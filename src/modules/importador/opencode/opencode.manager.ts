import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ChildProcess, spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { OpenCodeClient } from './opencode.client.js';
import { buildOpenCodeEnv } from './opencode-env.js';
import { assertLoopbackOpenCodeUrl } from '../../../config/opencode-url.js';
import { OpenCodeStatus } from '../importador.types.js';

type ManagerStatus = 'disabled' | 'stopped' | 'starting' | 'ready' | 'error';

@Injectable()
export class OpenCodeManagerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OpenCodeManagerService.name);
  private readonly enabled: boolean;
  private readonly managed: boolean;
  private readonly workspace: string;
  private readonly agent: string;
  private readonly model: string;
  private readonly preferredPort: number;
  private readonly startTimeoutMs: number;
  private readonly bin: string;
  private readonly externalBaseUrl: string | null;
  private readonly externalPassword: string | null;
  private readonly externalPasswordFile: string;
  private readonly externalMode: boolean;

  private statusValue: ManagerStatus = 'stopped';
  private version: string | null = null;
  private modelAvailable = false;
  private vision = false;
  private lastError: string | null = null;
  private child: ChildProcess | null = null;
  private stopping = false;
  private shuttingDown = false;
  private restartTimer: NodeJS.Timeout | null = null;
  private healthTimer: NodeJS.Timeout | null = null;
  private startPromise: Promise<OpenCodeStatus> | null = null;
  private restartAttempts = 0;
  private currentPort: number | null = null;
  private recentLogs: string[] = [];

  constructor(
    private readonly config: ConfigService,
    private readonly client: OpenCodeClient,
  ) {
    const rawEnabled = this.config.get<string | boolean>('IMPORTADOR_ENABLED');
    this.enabled = rawEnabled === true || rawEnabled === 'true';
    this.externalMode =
      String(this.config.get<string>('IMPORTADOR_MODE') ?? '')
        .trim()
        .toLowerCase() === 'external';
    this.externalBaseUrl = this.config.get<string>('OPENCODE_BASE_URL')?.trim() || null;
    this.managed = this.parseBoolean(
      this.config.get<string | boolean>('OPENCODE_MANAGED'),
      !this.externalBaseUrl,
    );
    this.workspace = path.resolve(
      this.config.get<string>('OPENCODE_WORKSPACE')?.trim() ||
        path.join(process.cwd(), '..', 'catalog-agent'),
    );
    this.agent = this.config.get<string>('OPENCODE_AGENT')?.trim() || 'catalog-manager';
    this.model =
      this.config.get<string>('OPENCODE_MODEL')?.trim() ||
      'opencode-go/deepseek-v4.1-flash';
    this.preferredPort = Number(this.config.get<string | number>('OPENCODE_PORT') ?? 4097) || 4097;
    this.startTimeoutMs =
      Number(this.config.get<string | number>('OPENCODE_START_TIMEOUT_MS') ?? 25000) || 25000;
    this.bin = this.config.get<string>('OPENCODE_BIN')?.trim() || 'opencode';
    this.externalPassword = this.config.get<string>('OPENCODE_PASSWORD')?.trim() || null;
    this.externalPasswordFile =
      this.config.get<string>('OPENCODE_PASSWORD_FILE')?.trim() ||
      path.join(os.homedir(), '.config', 'opencode', 'service.json');
  }

  onApplicationBootstrap(): void {
    if (!this.enabled || this.externalMode) {
      this.statusValue = 'disabled';
      return;
    }
    void this.ensureStarted().catch((error: unknown) => {
      this.logger.warn(`OpenCode no pudo iniciar: ${this.describeError(error)}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    await this.stop();
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  isExternalMode(): boolean {
    return this.externalMode;
  }

  isStopping(): boolean {
    return this.stopping || this.shuttingDown;
  }

  getWorkspace(): string {
    return this.workspace;
  }

  getAgent(): string {
    return this.agent;
  }

  getModel(): string {
    return this.model;
  }

  getStatus(): OpenCodeStatus {
    return {
      enabled: this.enabled && !this.externalMode,
      managed: this.externalMode ? false : this.managed,
      connected: this.statusValue === 'ready',
      starting: this.statusValue === 'starting',
      version: this.version,
      agent: this.agent,
      model: this.model,
      modelAvailable: this.modelAvailable,
      vision: this.vision,
      workspaceName: path.basename(this.workspace),
      lastError: this.lastError,
    };
  }

  async ensureStarted(): Promise<OpenCodeStatus> {
    if (this.externalMode) return this.getStatus();
    if (!this.enabled) return this.getStatus();
    if (this.statusValue === 'ready' && this.client.hasEndpoint()) return this.getStatus();
    if (this.startPromise) {
      await this.startPromise;
      return this.getStatus();
    }
    this.startPromise = this.start();
    try {
      await this.startPromise;
    } finally {
      this.startPromise = null;
    }
    return this.getStatus();
  }

  async start(): Promise<OpenCodeStatus> {
    if (this.externalMode) {
      throw new ServiceUnavailableException(
        'El importador está en modo externo: OpenCode se gestiona fuera del backend.',
      );
    }
    if (!this.enabled) {
      throw new ServiceUnavailableException('El importador está deshabilitado.');
    }
    if (this.statusValue === 'ready' && this.client.hasEndpoint()) return this.getStatus();
    if (this.statusValue === 'starting') return this.getStatus();
    this.statusValue = 'starting';
    this.lastError = null;
    this.stopping = false;

    try {
      if (this.managed) {
        await this.startManaged();
      } else {
        await this.connectExternal();
      }
      if (this.stopping) {
        return this.getStatus();
      }
      this.statusValue = 'ready';
      this.restartAttempts = 0;
      this.startHealthTimer();
      this.logger.log(
        `OpenCode listo (${this.version ?? 'versión desconocida'}) en ${this.managed ? `127.0.0.1:${this.currentPort}` : 'modo externo'}, agente ${this.agent}`,
      );
      return this.getStatus();
    } catch (error) {
      if (this.stopping) {
        this.statusValue = 'stopped';
        return this.getStatus();
      }
      this.statusValue = 'error';
      this.lastError = this.describeError(error);
      this.client.clearEndpoint();
      this.stopping = true;
      await this.killChild();
      this.stopping = false;
      this.currentPort = null;
      throw new ServiceUnavailableException(
        `No se pudo iniciar OpenCode: ${this.lastError}`,
      );
    }
  }

  async stop(): Promise<OpenCodeStatus> {
    this.stopping = true;
    this.clearTimers();
    this.statusValue = this.enabled ? 'stopped' : 'disabled';
    this.version = null;
    this.modelAvailable = false;
    this.vision = false;
    await this.killChild();
    this.client.clearEndpoint();
    this.currentPort = null;
    this.stopping = false;
    return this.getStatus();
  }

  async restart(): Promise<OpenCodeStatus> {
    if (this.externalMode) {
      throw new ServiceUnavailableException(
        'El importador está en modo externo: OpenCode se gestiona fuera del backend.',
      );
    }
    if (!this.enabled) {
      throw new ServiceUnavailableException('El importador está deshabilitado.');
    }
    if (!this.managed) {
      await this.stop();
      return this.start();
    }
    await this.stop();
    return this.start();
  }

  private async startManaged(): Promise<void> {
    await this.killChild();
    const workspaceStat = await stat(this.workspace).catch(() => null);
    if (!workspaceStat?.isDirectory()) {
      throw new Error(`No existe el workspace de OpenCode: ${this.workspace}`);
    }

    const port = await this.findFreePort(this.preferredPort);
    this.currentPort = port;
    const child = spawn(
      this.bin,
      ['serve', '--hostname', '127.0.0.1', '--port', String(port), '--print-logs'],
      {
        cwd: this.workspace,
        env: buildOpenCodeEnv(),
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    this.child = child;

    let password: string | null = null;
    const onData = (buffer: Buffer): void => {
      const text = buffer.toString();
      const match = text.match(/server password ([^\s]+)/);
      if (match && !password) password = match[1];
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        if (/server password/i.test(line)) continue;
        this.recentLogs.push(line.slice(0, 300));
        if (this.recentLogs.length > 30) this.recentLogs.shift();
      }
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.once('error', (error) => {
      this.lastError = `No se pudo ejecutar ${this.bin}: ${error.message}`;
    });
    child.once('exit', (code, signal) => {
      if (this.stopping) return;
      this.statusValue = 'error';
      this.lastError = `OpenCode terminó inesperadamente (código ${code ?? 'null'}, señal ${signal ?? 'null'}).`;
      this.client.clearEndpoint();
      this.currentPort = null;
      this.scheduleRestart();
    });

    const deadline = Date.now() + this.startTimeoutMs;
    while (!password && Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(this.lastError ?? 'OpenCode terminó antes de entregar el password.');
      }
      await this.sleep(100);
    }
    if (!password) {
      throw new Error('OpenCode no entregó el password de servicio a tiempo.');
    }

    this.client.setEndpoint(`http://127.0.0.1:${port}`, password);
    await this.waitForHealth(deadline);
    await this.waitForAgent(deadline);
    await this.refreshCapabilities();
  }

  private async connectExternal(): Promise<void> {
    const baseUrl = this.externalBaseUrl ?? 'http://127.0.0.1:4097';
    try {
      assertLoopbackOpenCodeUrl(baseUrl);
    } catch (error) {
      throw new Error(
        error instanceof Error ? error.message : 'OPENCODE_BASE_URL no es válida.',
      );
    }
    const password =
      this.externalPassword ?? (await this.readExternalPassword(this.externalPasswordFile));
    if (!password) {
      throw new Error(
        'OpenCode externo requiere OPENCODE_PASSWORD o un archivo con el password de servicio.',
      );
    }
    this.client.setEndpoint(baseUrl, password);
    const deadline = Date.now() + this.startTimeoutMs;
    await this.waitForHealth(deadline);
    await this.waitForAgent(deadline);
    await this.refreshCapabilities();
  }

  private async waitForHealth(deadline: number): Promise<void> {
    let last: unknown = null;
    while (Date.now() < deadline) {
      try {
        const info = await this.client.getInfo();
        this.version = info.version;
        return;
      } catch (error) {
        last = error;
        await this.sleep(250);
      }
    }
    throw new Error(`OpenCode no respondió a /api/info. ${this.describeError(last)}`);
  }

  private async waitForAgent(deadline: number): Promise<void> {
    let last: unknown = null;
    while (Date.now() < deadline) {
      try {
        const agents = await this.client.getAgents(this.workspace);
        if (agents.some((agent) => agent.id === this.agent)) return;
        await this.sleep(500);
      } catch (error) {
        last = error;
        await this.sleep(500);
      }
    }
    throw new Error(
      `El agente ${this.agent} no apareció en ${this.workspace}. ${this.describeError(last)}`,
    );
  }

  private async refreshCapabilities(): Promise<void> {
    this.modelAvailable = false;
    this.vision = false;
    try {
      const models = await this.client.getModels();
      const [providerID, ...rest] = this.model.split('/');
      const modelId = rest.join('/');
      const found = models.find(
        (model) => model.providerID === providerID && (model.modelID ?? model.id) === modelId,
      );
      if (!found) {
        this.lastError = `El modelo ${this.model} no está disponible en OpenCode.`;
        return;
      }
      this.modelAvailable = true;
      this.vision = Boolean(found.capabilities?.input?.includes('image'));
      if (!this.vision) {
        this.lastError = `El modelo ${this.model} no acepta imágenes.`;
      }
    } catch (error) {
      this.lastError = `No se pudieron leer las capacidades del modelo: ${this.describeError(error)}`;
    }
  }

  private startHealthTimer(): void {
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.healthTimer = setInterval(() => {
      void this.healthCheck();
    }, 15_000);
    this.healthTimer.unref?.();
  }

  private async healthCheck(): Promise<void> {
    if (!this.enabled || this.stopping) return;
    if (this.statusValue !== 'ready') return;
    try {
      await this.client.getInfo();
    } catch (error) {
      this.lastError = `OpenCode dejó de responder: ${this.describeError(error)}`;
      this.statusValue = 'error';
      this.client.clearEndpoint();
      this.scheduleRestart();
    }
  }

  private scheduleRestart(): void {
    if (!this.managed || this.stopping || this.restartTimer) return;
    if (this.restartAttempts >= 3) {
      this.lastError = `${this.lastError ?? 'OpenCode se detuvo.'} Se agotaron los reintentos automáticos.`;
      return;
    }
    this.restartAttempts += 1;
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.stopping) return;
      this.logger.warn(`Reintentando iniciar OpenCode (${this.restartAttempts}/3).`);
      void (async () => {
        await this.killChild();
        await this.start();
      })().catch((error: unknown) => {
        this.logger.warn(`Reintento de OpenCode falló: ${this.describeError(error)}`);
      });
    }, 2000);
    this.restartTimer.unref?.();
  }

  private async killChild(): Promise<void> {
    const child = this.child;
    this.child = null;
    if (!child || child.exitCode !== null) return;
    child.kill('SIGTERM');
    const exited = await Promise.race([
      new Promise<boolean>((resolve) => child.once('exit', () => resolve(true))),
      this.sleep(5000).then(() => false),
    ]);
    if (!exited) {
      child.kill('SIGKILL');
      await this.sleep(200);
    }
  }

  private clearTimers(): void {
    if (this.healthTimer) {
      clearInterval(this.healthTimer);
      this.healthTimer = null;
    }
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
  }

  private async findFreePort(start: number): Promise<number> {
    for (let port = start; port < start + 30; port += 1) {
      if (await this.isPortFree(port)) return port;
    }
    throw new Error(`No hay un puerto libre entre ${start} y ${start + 29}.`);
  }

  private isPortFree(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const server = net.createServer();
      server.once('error', () => resolve(false));
      server.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
        server.close(() => resolve(true));
      });
    });
  }

  private async readExternalPassword(file: string): Promise<string | null> {
    try {
      const raw = await readFile(file, 'utf8');
      const parsed = JSON.parse(raw) as { password?: unknown };
      return typeof parsed.password === 'string' && parsed.password ? parsed.password : null;
    } catch {
      return null;
    }
  }

  private parseBoolean(value: string | boolean | undefined, fallback: boolean): boolean {
    if (typeof value === 'boolean') return value;
    if (value === undefined) return fallback;
    return value === 'true' || value === '1';
  }

  private describeError(error: unknown): string {
    return error instanceof Error ? error.message : 'error desconocido';
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
