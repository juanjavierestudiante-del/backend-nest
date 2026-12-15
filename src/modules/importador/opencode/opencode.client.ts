import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';

interface OpenCodeResponse<T> {
  data: T;
}

interface OpenCodeSession {
  id: string;
  location?: { directory?: string };
}

interface OpenCodeAgent {
  id: string;
  model?: { providerID?: string; id?: string };
}

interface OpenCodeModel {
  providerID: string;
  modelID?: string;
  id?: string;
  capabilities?: { input?: string[] };
}

interface OpenCodeMessagePart {
  type: string;
  text?: string;
}

interface OpenCodeMessage {
  type: string;
  time?: { created?: number };
  content?: OpenCodeMessagePart[];
  error?: { type?: string; message?: string; status?: number };
  finish?: string;
}

export interface OpenCodeSessionRef {
  id: string;
  location?: { directory?: string };
}

export interface OpenCodePromptResult {
  text: string;
  message: OpenCodeMessage;
}

export class OpenCodeHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message);
    this.name = 'OpenCodeHttpError';
  }
}

export class OpenCodeRunError extends Error {
  constructor(
    message: string,
    readonly type: string,
  ) {
    super(message);
    this.name = 'OpenCodeRunError';
  }
}

@Injectable()
export class OpenCodeClient {
  private readonly logger = new Logger(OpenCodeClient.name);
  private endpoint: { baseUrl: string; password: string } | null = null;

  setEndpoint(baseUrl: string, password: string): void {
    this.endpoint = { baseUrl: baseUrl.replace(/\/+$/, ''), password };
  }

  clearEndpoint(): void {
    this.endpoint = null;
  }

  hasEndpoint(): boolean {
    return this.endpoint !== null;
  }

  async getInfo(): Promise<{ version: string; urls?: string[] }> {
    return this.request<{ version: string; urls?: string[] }>('/api/info', { method: 'GET' }, 5000);
  }

  async getAgents(location: string): Promise<OpenCodeAgent[]> {
    const query = new URLSearchParams({ 'location[directory]': location });
    const response = await this.request<OpenCodeResponse<OpenCodeAgent[]>>(
      `/api/agent?${query.toString()}`,
      { method: 'GET' },
      5000,
    );
    return response.data ?? [];
  }

  async getModels(): Promise<OpenCodeModel[]> {
    const response = await this.request<OpenCodeResponse<OpenCodeModel[]>>(
      '/api/model',
      { method: 'GET' },
      10000,
    );
    return response.data ?? [];
  }

  async getSession(sessionId: string): Promise<OpenCodeSession | null> {
    try {
      const response = await this.request<OpenCodeResponse<OpenCodeSession>>(
        `/api/session/${encodeURIComponent(sessionId)}`,
        { method: 'GET' },
        5000,
      );
      return response.data;
    } catch (error) {
      if (error instanceof OpenCodeHttpError && error.status === 404) return null;
      throw error;
    }
  }

  async createSession(input: {
    title: string;
    location: string;
    agent: string;
    model: string;
  }): Promise<OpenCodeSessionRef> {
    const [providerID, ...rest] = input.model.split('/');
    const modelId = rest.join('/');
    if (!providerID || !modelId) {
      throw new Error(`OPENCODE_MODEL inválido: ${input.model}`);
    }
    const response = await this.request<OpenCodeResponse<OpenCodeSessionRef>>(
      '/api/session',
      {
        method: 'POST',
        body: JSON.stringify({
          title: input.title,
          location: { directory: input.location },
          agent: input.agent,
          model: { providerID, id: modelId },
        }),
      },
      15000,
    );
    return response.data;
  }

  async prompt(
    sessionId: string,
    input: { text: string; files?: Array<{ uri: string; name: string }> },
  ): Promise<{ id: string; time: { created: number } }> {
    const response = await this.request<OpenCodeResponse<{ id: string; time: { created: number } }>>(
      `/api/session/${encodeURIComponent(sessionId)}/prompt`,
      {
        method: 'POST',
        body: JSON.stringify({
          id: `msg_${randomUUID()}`,
          text: input.text,
          ...(input.files?.length ? { files: input.files } : {}),
        }),
      },
      15000,
    );
    return response.data;
  }

  async waitForIdle(sessionId: string, timeoutMs: number): Promise<'idle' | 'timeout'> {
    try {
      const res = await fetch(
        `${this.requireEndpoint().baseUrl}/api/experimental/session/${encodeURIComponent(sessionId)}/wait`,
        {
          method: 'POST',
          headers: this.headers(),
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      if (res.status === 204) return 'idle';
      if (res.status === 404) {
        throw new OpenCodeHttpError('Sesión de OpenCode no encontrada.', 404, '');
      }
      const body = await res.text();
      throw new OpenCodeHttpError(
        `OpenCode respondió ${res.status} al esperar la sesión.`,
        res.status,
        body.slice(0, 500),
      );
    } catch (error) {
      if (this.isTimeout(error)) return 'timeout';
      throw error;
    }
  }

  async getMessages(sessionId: string): Promise<OpenCodeMessage[]> {
    const response = await this.request<OpenCodeResponse<OpenCodeMessage[]>>(
      `/api/session/${encodeURIComponent(sessionId)}/message`,
      { method: 'GET' },
      10000,
    );
    return response.data ?? [];
  }

  async interrupt(sessionId: string): Promise<boolean> {
    try {
      const res = await fetch(
        `${this.requireEndpoint().baseUrl}/api/session/${encodeURIComponent(sessionId)}/interrupt`,
        {
          method: 'POST',
          headers: this.headers(),
          signal: AbortSignal.timeout(5000),
        },
      );
      return res.ok || res.status === 204;
    } catch (error) {
      this.logger.warn(`No se pudo interrumpir la sesión: ${this.describeError(error)}`);
      return false;
    }
  }

  async promptAndWait(input: {
    sessionId: string;
    text: string;
    files?: Array<{ uri: string; name: string }>;
    timeoutMs: number;
  }): Promise<OpenCodePromptResult> {
    const sent = await this.prompt(input.sessionId, { text: input.text, files: input.files });
    const startedAt = Number.isFinite(sent.time?.created) ? sent.time.created : Date.now();
    const deadline = Date.now() + input.timeoutMs;
    const wait = await this.waitForIdle(
      input.sessionId,
      Math.max(1000, Math.min(input.timeoutMs, deadline - Date.now())),
    );

    let message = this.pickAssistant(await this.getMessages(input.sessionId), startedAt);
    while (!message && wait === 'timeout' && Date.now() < deadline) {
      await this.sleep(1000);
      message = this.pickAssistant(await this.getMessages(input.sessionId), startedAt);
    }

    if (!message) {
      throw new OpenCodeRunError('OpenCode no devolvió una respuesta a tiempo.', 'timeout');
    }
    if (message.error?.message) {
      throw new OpenCodeRunError(message.error.message, message.error.type ?? 'provider-error');
    }

    const text = (message.content ?? [])
      .filter((part) => part.type === 'text')
      .map((part) => part.text ?? '')
      .join('\n')
      .trim();

    if (!text) {
      throw new OpenCodeRunError(
        message.finish === 'error'
          ? 'El modelo terminó con error sin devolver texto.'
          : 'El modelo no devolvió texto.',
        'empty-response',
      );
    }
    return { text, message };
  }

  private pickAssistant(messages: OpenCodeMessage[], after: number): OpenCodeMessage | null {
    return (
      messages.find(
        (message) =>
          message.type === 'assistant' &&
          (message.time?.created ?? 0) >= after &&
          (message.error?.message || (message.content ?? []).some((part) => part.type === 'text')),
      ) ?? null
    );
  }

  private async request<T>(path: string, init: RequestInit, timeoutMs: number): Promise<T> {
    const endpoint = this.requireEndpoint();
    try {
      const res = await fetch(`${endpoint.baseUrl}${path}`, {
        ...init,
        headers: {
          ...this.headers(),
          ...(init.body ? { 'content-type': 'application/json' } : {}),
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const body = await res.text();
      if (!res.ok) {
        throw new OpenCodeHttpError(
          `OpenCode respondió ${res.status}.`,
          res.status,
          body.slice(0, 500),
        );
      }
      return body ? (JSON.parse(body) as T) : ({} as T);
    } catch (error) {
      if (error instanceof OpenCodeHttpError) throw error;
      if (this.isTimeout(error)) {
        throw new OpenCodeHttpError('OpenCode no respondió a tiempo.', 504, '');
      }
      throw new OpenCodeHttpError(
        `No se pudo conectar con OpenCode: ${this.describeError(error)}`,
        503,
        '',
      );
    }
  }

  private headers(): Record<string, string> {
    const endpoint = this.requireEndpoint();
    const basic = Buffer.from(`opencode:${endpoint.password}`).toString('base64');
    return { authorization: `Basic ${basic}` };
  }

  private requireEndpoint(): { baseUrl: string; password: string } {
    if (!this.endpoint) {
      throw new OpenCodeHttpError('OpenCode no está configurado.', 503, '');
    }
    return this.endpoint;
  }

  private isTimeout(error: unknown): boolean {
    return (
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
    );
  }

  private describeError(error: unknown): string {
    return error instanceof Error ? error.message : 'error desconocido';
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
