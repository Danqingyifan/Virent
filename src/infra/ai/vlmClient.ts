import type { Message } from '@/i18n/language';

export type VlmPresetKey = 'OPENAI_COMPAT' | 'LOCAL_PC';

export interface VlmConfig {
  preset: VlmPresetKey;
  baseUrl: string;
  model: string;
}

export const VLM_PRESETS: Record<
  VlmPresetKey,
  {
    label: Message;
    baseUrl: string;
    model: string;
    hint: Message;
    requiresApiKey: boolean;
    timeoutMs: number;
  }
> = {
  OPENAI_COMPAT: {
    label: ['云端 API', 'Cloud API'],
    baseUrl: '',
    model: '',
    hint: [
      '兼容任意 OpenAI Chat Completions 视觉接口，填写你的接口地址、模型名与 API Key 即可。',
      'Works with any OpenAI-compatible vision API. Enter your endpoint URL, model name, and API key.',
    ],
    requiresApiKey: true,
    timeoutMs: 60000,
  },
  LOCAL_PC: {
    label: ['本地电脑', 'Local PC'],
    baseUrl: '',
    model: '',
    hint: [
      '直连你电脑上的 Ollama / LM Studio 或自建视觉服务（局域网或 Tailscale 地址，无鉴权时 API Key 可留空）。',
      'Connect directly to Ollama, LM Studio, or a self-hosted service on your computer (LAN or Tailscale). API key is optional.',
    ],
    requiresApiKey: false,
    timeoutMs: 120000,
  },
};

export function normalizeVlmPreset(raw: unknown): VlmPresetKey {
  return raw === 'LOCAL_PC' ? 'LOCAL_PC' : 'OPENAI_COMPAT';
}

export function extractContentFromResponseJson(json: unknown): string {
  if (Array.isArray(json)) {
    return JSON.stringify(json);
  }
  if (!json || typeof json !== 'object') return '';
  const obj = json as Record<string, unknown>;

  // Direct custom PC OCR JSON response: { orders: [...] }
  if (Array.isArray(obj.orders)) {
    return JSON.stringify(obj.orders);
  }

  // Standard OpenAI Chat Completions: { choices: [{ message: { content } }] }
  if (Array.isArray(obj.choices) && obj.choices.length > 0) {
    const msg = (obj.choices[0] as Record<string, unknown>)?.message as
      | Record<string, unknown>
      | undefined;
    const content = msg?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content
        .map((part) =>
          part &&
          typeof part === 'object' &&
          typeof (part as Record<string, unknown>).text === 'string'
            ? String((part as Record<string, unknown>).text)
            : '',
        )
        .join('\n');
    }
  }

  // Ollama native /api/chat response: { message: { content } }
  if (obj.message && typeof obj.message === 'object') {
    const content = (obj.message as Record<string, unknown>).content;
    if (typeof content === 'string') return content;
  }

  return '';
}

export async function testVlmEndpointConnection(params: {
  config: VlmConfig;
  apiKey: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const fetchFn = params.fetchImpl ?? fetch;
  const preset = normalizeVlmPreset(params.config.preset);
  const presetMeta = VLM_PRESETS[preset];
  const apiKey = params.apiKey.trim();
  const baseUrl = params.config.baseUrl.trim();
  const model = params.config.model.trim();

  if (!baseUrl || !model) {
    return { ok: false, latencyMs: 0, message: '请先填写接口地址与模型名称' };
  }
  if (presetMeta.requiresApiKey && !apiKey) {
    return { ok: false, latencyMs: 0, message: '请先填写 API Key' };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  const start = Date.now();

  try {
    const res = await fetchFn(baseUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        max_tokens: 8,
        stream: false,
        messages: [{ role: 'user', content: 'ping' }],
      }),
      signal: controller.signal,
    });
    const latencyMs = Date.now() - start;
    const bodyText = await res.text();
    if (res.ok) {
      return {
        ok: true,
        latencyMs,
        message: `连接成功（${latencyMs} ms），模型「${model}」已就绪`,
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        latencyMs,
        message: `鉴权失败（HTTP ${res.status}），请检查 API Key 是否正确`,
      };
    }
    if (res.status === 404) {
      return {
        ok: false,
        latencyMs,
        message: `接口地址或模型名不存在（HTTP 404）：${bodyText.slice(0, 120)}`,
      };
    }
    return {
      ok: false,
      latencyMs,
      message: `接口返回 HTTP ${res.status}：${bodyText.slice(0, 120)}`,
    };
  } catch (err) {
    const latencyMs = Date.now() - start;
    if (controller.signal.aborted) {
      return {
        ok: false,
        latencyMs,
        message: '连接超时（12 秒），请检查网络或电脑端防火墙/内网穿透',
      };
    }
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      latencyMs,
      message: `无法连接到该地址（${msg}）。若连接自己电脑，请确认手机与电脑在同一 Wi-Fi 或已开启 Tailscale/内网穿透`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function requestVlmVisionCompletion(params: {
  config: VlmConfig;
  apiKey: string;
  systemPrompt: string;
  userPrompt: string;
  imageBase64: string;
  mimeType?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
}): Promise<string> {
  const fetchFn = params.fetchImpl ?? fetch;
  const preset = normalizeVlmPreset(params.config.preset);
  const presetMeta = VLM_PRESETS[preset];
  const apiKey = params.apiKey.trim();
  const baseUrl = params.config.baseUrl.trim();
  const model = params.config.model.trim();

  if (!baseUrl || !model) {
    throw new Error('请先配置视觉模型接口地址与模型名称');
  }
  if (presetMeta.requiresApiKey && !apiKey) {
    throw new Error('请先填写视觉模型 API Key');
  }

  const mime = params.mimeType || 'image/jpeg';
  const dataUrl = params.imageBase64.startsWith('data:')
    ? params.imageBase64
    : `data:${mime};base64,${params.imageBase64}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const timeoutMs = presetMeta.timeoutMs;
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  if (params.signal) {
    if (params.signal.aborted) {
      throw new Error('已取消识别');
    }
    params.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const requestBody: Record<string, unknown> = {
    model,
    temperature: 0.1,
    stream: false,
    messages: [
      { role: 'system', content: params.systemPrompt },
      {
        role: 'user',
        content: [
          { type: 'text', text: params.userPrompt },
          { type: 'image_url', image_url: { url: dataUrl } },
        ],
      },
    ],
  };

  // Scope non-standard thinking toggle strictly to endpoints that support it
  const isOllamaEndpoint =
    preset === 'LOCAL_PC' || /:11434\b|\/api\/chat\b/i.test(baseUrl);
  const isDashScopeEndpoint = /dashscope\.aliyuncs\.com/i.test(baseUrl);
  if (isOllamaEndpoint) {
    requestBody.think = false;
  } else if (isDashScopeEndpoint && /qwen3/i.test(model)) {
    requestBody.enable_thinking = false;
  }

  try {
    const res = await fetchFn(baseUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    const rawBody = await res.text();
    if (!res.ok) {
      throw new Error(
        `视觉模型接口返回 HTTP ${res.status}：${rawBody.slice(0, 200)}`,
      );
    }

    let json: { error?: { message?: string } };
    try {
      json = JSON.parse(rawBody) as { error?: { message?: string } };
    } catch {
      throw new Error(
        `视觉模型返回了非 JSON 响应：${rawBody.slice(0, 160)}`,
      );
    }
    if (
      json &&
      typeof json === 'object' &&
      !Array.isArray(json) &&
      json.error?.message
    ) {
      throw new Error(`模型返回错误：${json.error.message}`);
    }
    const content = extractContentFromResponseJson(json);
    if (!content) {
      throw new Error('模型未返回任何识别文本，请更换更清晰的截图重试');
    }
    return content;
  } catch (err) {
    if (controller.signal.aborted) {
      if (!timedOut && params.signal?.aborted) {
        throw new Error('已取消识别');
      }
      throw new Error(
        `视觉模型识别超时（${Math.round(timeoutMs / 1000)} 秒），请检查网络或裁剪单张长图后重试`,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (params.signal) {
      params.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
