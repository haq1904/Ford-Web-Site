'use strict';

const { invalid } = require('../../shared/errors');

const MAX_MESSAGE_CHARS = 1500;
const MAX_CONTEXT_ITEMS = 8;
const MAX_CONTEXT_ITEM_CHARS = 1500;
const MAX_COMBINED_CHARS = 14000;

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function validateTextField(value, field, maxChars) {
  if (typeof value !== 'string' || value.includes('\0')) {
    throw invalid(field, 'Nội dung văn bản không hợp lệ.');
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw invalid(field, 'Nội dung không được để trống.');
  }
  if ([...trimmed].length > maxChars) {
    throw invalid(field, `Nội dung vượt quá giới hạn ${maxChars} ký tự.`);
  }
  return trimmed;
}

function validateChatRequest(body) {
  if (!isPlainObject(body)) {
    throw invalid(null, 'Dữ liệu yêu cầu phải là đối tượng JSON.');
  }
  for (const key of Object.keys(body)) {
    if (key !== 'message' && key !== 'context') {
      throw invalid(key, 'Trường không được hỗ trợ.');
    }
  }
  if (!Object.hasOwn(body, 'message')) {
    throw invalid('message', 'Trường message là bắt buộc.');
  }
  const message = validateTextField(body.message, 'message', MAX_MESSAGE_CHARS);

  const rawContext = body.context === undefined ? [] : body.context;
  if (!Array.isArray(rawContext)) {
    throw invalid('context', 'context phải là mảng hội thoại.');
  }
  if (rawContext.length > MAX_CONTEXT_ITEMS) {
    throw invalid('context', `Chỉ giữ tối đa ${MAX_CONTEXT_ITEMS} lượt ngữ cảnh gần nhất.`);
  }

  const context = [];
  let totalChars = [...message].length;
  for (let i = 0; i < rawContext.length; i += 1) {
    const item = rawContext[i];
    if (!isPlainObject(item)) {
      throw invalid(`context[${i}]`, 'Phần tử ngữ cảnh không hợp lệ.');
    }
    for (const key of Object.keys(item)) {
      if (key !== 'role' && key !== 'content') {
        throw invalid(`context[${i}].${key}`, 'Trường ngữ cảnh không được hỗ trợ.');
      }
    }
    if (item.role !== 'user' && item.role !== 'assistant') {
      throw invalid(`context[${i}].role`, 'role phải là user hoặc assistant.');
    }
    const content = validateTextField(item.content, `context[${i}].content`, MAX_CONTEXT_ITEM_CHARS);
    totalChars += [...content].length;
    if (totalChars > MAX_COMBINED_CHARS) {
      throw invalid('context', 'Tổng độ dài hội thoại vượt quá giới hạn cho phép.');
    }
    context.push({ role: item.role, content });
  }

  return { message, context };
}

module.exports = {
  MAX_MESSAGE_CHARS,
  MAX_CONTEXT_ITEMS,
  MAX_CONTEXT_ITEM_CHARS,
  MAX_COMBINED_CHARS,
  isPlainObject,
  validateChatRequest,
};
