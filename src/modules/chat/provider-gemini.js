'use strict';

const { ApiError } = require('../../shared/errors');

function resolveEndpoint({ model, apiMode = 'auto' }) {
  const mode = String(apiMode || 'auto').trim().toLowerCase();
  const encodedModel = encodeURIComponent(model);
  if (mode === 'vertex-express') {
    return {
      mode: 'vertex-express',
      url: `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodedModel}:generateContent`,
    };
  }
  return {
    mode: 'aistudio',
    url: `https://generativelanguage.googleapis.com/v1beta/models/${encodedModel}:generateContent`,
  };
}

function parseCandidate(payload) {
  const candidate = Array.isArray(payload?.candidates) ? payload.candidates[0] : null;
  const content = candidate?.content || null;
  const parts = Array.isArray(content?.parts) ? content.parts : [];
  const texts = [];
  const functionCalls = [];

  for (const part of parts) {
    if (typeof part?.text === 'string' && part.text.length > 0 && !part.thought) {
      texts.push(part.text);
    }
    if (part?.functionCall && typeof part.functionCall.name === 'string') {
      functionCalls.push({
        name: part.functionCall.name,
        args: part.functionCall.args && typeof part.functionCall.args === 'object' ? part.functionCall.args : {},
      });
    }
  }

  const usageMeta = payload?.usageMetadata || {};
  const usage = {
    promptTokens: Number(usageMeta.promptTokenCount || 0),
    candidateTokens: Number(usageMeta.candidatesTokenCount || 0),
    totalTokens: Number(usageMeta.totalTokenCount || 0),
  };

  return {
    text: texts.join('\n').trim(),
    functionCalls,
    rawModelContent: content,
    finishReason: candidate?.finishReason || null,
    usage,
  };
}

function sanitizeProviderErrorMessage(rawText, apiKey) {
  if (!rawText) return '';
  let clean = String(rawText);
  if (apiKey) clean = clean.split(apiKey).join('[REDACTED]');
  return clean.slice(0, 300);
}

/**
 * Official Gemini REST API provider (supports both Vertex Express Mode AQ.* keys and AI Studio AIza* keys).
 * Uses x-goog-api-key header (never query string) and never includes apiKey in errors or logs.
 */
function createGeminiProvider({
  apiKey,
  model = 'gemini-3.5-flash-lite',
  apiMode = 'auto',
  timeoutMs = 20000,
  maxOutputTokens = 1024,
  fetchImpl = globalThis.fetch,
}) {
  if (!apiKey || typeof apiKey !== 'string') {
    throw new TypeError('Gemini API key is required');
  }
  if (typeof fetchImpl !== 'function') {
    throw new TypeError('fetch implementation is required');
  }

  const endpoint = resolveEndpoint({ apiKey, model, apiMode });

  return {
    model,
    mode: endpoint.mode,
    endpointUrl: endpoint.url,

    async generate({ systemInstruction, contents, functionDeclarations = [], toolCallingMode = null }) {
      const payload = {
        systemInstruction: { parts: [{ text: String(systemInstruction || '') }] },
        contents,
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens,
        },
      };
      if (Array.isArray(functionDeclarations) && functionDeclarations.length > 0) {
        payload.tools = [{ functionDeclarations }];
        if (typeof toolCallingMode === 'string' && toolCallingMode.trim()) {
          payload.toolConfig = {
            functionCallingConfig: {
              mode: toolCallingMode.trim(),
            },
          };
        }
      }

      let response;
      try {
        response = await fetchImpl(endpoint.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (err) {
        if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
          throw new ApiError(504, 'PROVIDER_TIMEOUT', 'Trợ lý AI phản hồi quá thời gian cho phép. Vui lòng thử lại.');
        }
        throw new ApiError(502, 'CHAT_PROVIDER_ERROR', 'Không thể kết nối tới dịch vụ AI.');
      }

      const rawText = await response.text().catch(() => '');
      let json = null;
      if (rawText) {
        try {
          json = JSON.parse(rawText);
        } catch {
          json = null;
        }
      }

      if (!response.ok) {
        if (response.status === 429) {
          const retryAfter = Number(response.headers?.get?.('retry-after') || 0);
          const err = new ApiError(429, 'PROVIDER_RATE_LIMITED', 'Dịch vụ AI đang quá tải giới hạn gọi. Vui lòng thử lại sau ít phút.');
          if (retryAfter > 0) err.retryAfter = retryAfter;
          throw err;
        }
        if (response.status === 401 || response.status === 403) {
          throw new ApiError(503, 'CHAT_PROVIDER_ERROR', 'Kết nối dịch vụ AI bị từ chối hoặc khóa truy cập không hợp lệ.');
        }
        const safeDetail = sanitizeProviderErrorMessage(json?.error?.message || rawText, apiKey);
        const err = new ApiError(502, 'CHAT_PROVIDER_ERROR', 'Dịch vụ AI gặp lỗi khi xử lý yêu cầu.');
        err.providerStatus = response.status;
        err.providerDetail = safeDetail;
        throw err;
      }

      if (!json || typeof json !== 'object') {
        throw new ApiError(502, 'CHAT_PROVIDER_ERROR', 'Phản hồi từ dịch vụ AI không hợp lệ.');
      }

      return parseCandidate(json);
    },
  };
}

module.exports = {
  createGeminiProvider,
  resolveEndpoint,
  parseCandidate,
};
