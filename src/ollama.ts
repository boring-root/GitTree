import { ChatTurn, chatActions } from './chat';

const localAddress = 'http://127.0.0.1:11434';
const preferredModels = ['qwen2.5:3b', 'llama3.2:3b', 'mistral:7b'];

interface ModelEntry {
  name?: string;
  remote_host?: string;
  remote_model?: string;
}

export class OllamaClient {
  constructor(private readonly transport: typeof fetch = fetch) {}

  async listLocalModels(signal?: AbortSignal): Promise<string[]> {
    const timeout = AbortSignal.timeout(5000);
    const response = await this.transport(`${localAddress}/api/tags`, {
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      redirect: 'error'
    }).catch(() => {
      signal?.throwIfAborted();
      throw new Error('Could not connect to Ollama. Open Ollama or run ollama serve, then try again.');
    });
    if (!response.ok) throw new Error(`Ollama could not list local models (HTTP ${response.status}).`);
    const { models } = await response.json() as { models?: ModelEntry[] };
    const localModels = (Array.isArray(models) ? models : []).flatMap(model => {
      if (typeof model?.name !== 'string' || !model.name.trim() || model.remote_host || model.remote_model
        || /(?:-|:)cloud(?::|$)/i.test(model.name)) return [];
      return [model.name];
    });
    if (!localModels.length) throw new Error('No local Ollama model is installed. Run ollama pull qwen2.5:3b, then try again.');
    return [...new Set(localModels)];
  }

  async selectModel(preferred: string, signal: AbortSignal): Promise<string> {
    const localModels = await this.listLocalModels(signal);
    if (preferred) {
      const name = localModels.find(model => model === preferred || model === `${preferred}:latest`);
      if (name) return name;
      throw new Error(`Ollama does not have an installed local model named ${preferred}. Use Choose Model to select another one.`);
    }

    return preferredModels.find(name => localModels.includes(name)) ?? localModels[0];
  }

  async reply(model: string, instructions: string, turns: ChatTurn[], signal: AbortSignal): Promise<string> {
    const response = await this.transport(`${localAddress}/api/chat`, {
      method: 'POST',
      redirect: 'error',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: instructions },
          ...turns.map(turn => ({ role: turn.role, content: turn.text }))
        ],
        stream: false,
        ...(model.startsWith('qwen3:') ? { think: false } : {}),
        format: {
          type: 'object',
          properties: {
            reply: { type: 'string' },
            action: { type: 'string', enum: ['none', ...Object.keys(chatActions)] },
            value: { type: 'string' }
          },
          required: ['reply', 'action', 'value'],
          additionalProperties: false
        },
        options: { temperature: 0.15, num_predict: 450 }
      })
    }).catch(() => {
      signal.throwIfAborted();
      throw new Error('Ollama disconnected. Check that it is running and try again.');
    });

    if (!response.ok) {
      const result = await response.json().catch(() => ({})) as { error?: unknown };
      const detail = typeof result.error === 'string' ? result.error.split('\n')[0].slice(0, 240) : '';
      throw new Error([`Ollama could not answer (HTTP ${response.status}).`, detail].filter(Boolean).join(' '));
    }

    const result = await response.json() as { message?: { content?: string } };
    if (typeof result.message?.content !== 'string') throw new Error('Ollama returned an invalid reply.');
    return result.message.content;
  }
}
