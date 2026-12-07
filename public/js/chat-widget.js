(function (global) {
  'use strict';

  const STORAGE_KEY = 'pmf_chat_session_v1';
  const MAX_STORED_MESSAGES = 16;
  const MAX_CONTEXT_SENT = 4;

  const ROLE_LABELS = {
    sale: 'Bán hàng',
    ketoan: 'Kế toán',
    accountant: 'Kế toán',
    quanly: 'Quản lý',
    manager: 'Quản lý',
    admin: 'Quản trị',
    dangky: 'Đăng ký',
    registration: 'Đăng ký',
  };

  const ROLE_QUICK_PROMPTS = {
    sale: ['Đơn hàng của tôi', 'Thống kê cá nhân tháng này', 'Quy trình giữ xe 30 phút'],
    ketoan: ['Phiếu thu đang chờ duyệt', 'Đơn chờ duyệt bước 1', 'Yêu cầu hoàn tiền đang chờ'],
    admin: ['Tồn kho xe hiện tại', 'Đề xuất phân bổ xe', 'Đơn chờ duyệt bước 2'],
    dangky: ['Hồ sơ đăng ký biển số', 'Quy trình đăng ký và bàn giao'],
    quanly: ['Tổng quan bàn làm việc', 'Báo cáo vận hành', 'Yêu cầu xóa đơn chờ duyệt'],
  };

  const ROLE_CANONICAL = {
    sale: 'sale',
    ketoan: 'ketoan',
    accountant: 'ketoan',
    quanly: 'quanly',
    manager: 'quanly',
    admin: 'admin',
    dangky: 'dangky',
    registration: 'dangky',
  };

  function safeReadStorage() {
    try {
      const raw = global.sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function safeWriteStorage(state) {
    try {
      global.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota/private browsing errors
    }
  }

  function safeClearStorage() {
    try {
      global.sessionStorage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }

  function formatRoleSummary(roles, quota) {
    const base = (!Array.isArray(roles) || !roles.length)
      ? 'Chỉ đọc theo quyền tài khoản'
      : 'Quyền: ' + roles.map(r => ROLE_LABELS[String(r).toLowerCase()] || r).join(', ');
    if (quota && typeof quota.userDayRemaining === 'number' && typeof quota.userDayLimit === 'number') {
      return `${base} · Còn ${quota.userDayRemaining}/${quota.userDayLimit} lượt`;
    }
    return base;
  }

  function getQuickPromptsForRoles(roles) {
    const out = [];
    const seen = new Set();
    if (!Array.isArray(roles)) return out;
    for (const r of roles) {
      const key = ROLE_CANONICAL[String(r).toLowerCase()];
      const prompts = key ? ROLE_QUICK_PROMPTS[key] : null;
      if (!prompts) continue;
      for (const p of prompts) {
        if (!seen.has(p)) {
          seen.add(p);
          out.push(p);
          if (out.length >= 3) return out;
        }
      }
    }
    return out;
  }

  function initChatWidget() {
    const root = document.getElementById('pmf-chat-root');
    const toggleBtn = document.getElementById('pmf-chat-toggle');
    const panel = document.getElementById('pmf-chat-panel');
    const closeBtn = document.getElementById('pmf-chat-close');
    const clearBtn = document.getElementById('pmf-chat-clear');
    const roleHint = document.getElementById('pmf-chat-role-hint');
    const messagesEl = document.getElementById('pmf-chat-messages');
    const statusEl = document.getElementById('pmf-chat-status');
    const form = document.getElementById('pmf-chat-form');
    const input = document.getElementById('pmf-chat-input');
    const sendBtn = document.getElementById('pmf-chat-send');

    if (!root || !toggleBtn || !panel || !messagesEl || !form || !input || !sendBtn) return;

    let currentUserId = null;
    let currentRoles = [];
    let currentQuota = null;
    let chatReady = true;
    let statusFetched = false;
    let messages = [];
    let isOpen = false;
    let isSubmitting = false;

    function updateRoleHint() {
      if (roleHint) {
        roleHint.textContent = formatRoleSummary(currentRoles, currentQuota);
      }
    }

    function setStatus(text, isError) {
      if (!statusEl) return;
      if (!text) {
        statusEl.textContent = '';
        statusEl.hidden = true;
        statusEl.classList.remove('pmf-chat-status--error');
        return;
      }
      statusEl.textContent = text;
      statusEl.hidden = false;
      statusEl.classList.toggle('pmf-chat-status--error', Boolean(isError));
    }

    function persist() {
      if (!currentUserId) return;
      safeWriteStorage({
        userId: currentUserId,
        isOpen,
        messages: messages.slice(-MAX_STORED_MESSAGES),
      });
    }

    function renderMessages() {
      messagesEl.textContent = '';
      if (!messages.length) {
        const welcome = document.createElement('div');
        welcome.className = 'pmf-chat-msg pmf-chat-msg--assistant';
        const bubble = document.createElement('div');
        bubble.className = 'pmf-chat-bubble';
        bubble.textContent =
          'Xin chào! Tôi có thể giải thích quy trình nghiệp vụ đã xác minh và tra cứu số liệu chỉ đọc đúng theo quyền tài khoản của bạn.';
        welcome.appendChild(bubble);
        messagesEl.appendChild(welcome);

        const prompts = getQuickPromptsForRoles(currentRoles);
        if (prompts.length > 0) {
          const quickList = document.createElement('div');
          quickList.className = 'pmf-chat-quick-list';
          for (const promptText of prompts) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'pmf-chat-quick-btn';
            btn.textContent = promptText;
            btn.disabled = isSubmitting || !chatReady;
            btn.addEventListener('click', function () {
              if (isSubmitting || !chatReady) return;
              input.value = promptText;
              handleSend();
            });
            quickList.appendChild(btn);
          }
          messagesEl.appendChild(quickList);
        }
        return;
      }

      for (const msg of messages) {
        const item = document.createElement('div');
        item.className = 'pmf-chat-msg ' + (msg.role === 'user' ? 'pmf-chat-msg--user' : 'pmf-chat-msg--assistant');
        if (msg.isError) item.classList.add('pmf-chat-msg--error');

        const bubble = document.createElement('div');
        bubble.className = 'pmf-chat-bubble';
        bubble.textContent = String(msg.content || '');
        item.appendChild(bubble);

        messagesEl.appendChild(item);
      }
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }

    async function refreshStatus() {
      if (statusFetched || !currentUserId || !global.pmfApi || typeof global.pmfApi.requestRaw !== 'function') return;
      statusFetched = true;
      try {
        const res = await global.pmfApi.requestRaw('/api/v1/chat/status', { method: 'GET' });
        const data = res && res.data;
        if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.prototype.hasOwnProperty.call(data, 'ready')) {
          return;
        }
        if (data.quota) {
          currentQuota = data.quota;
          updateRoleHint();
        }
        if (data.ready === false) {
          chatReady = false;
          syncComposerLock();
          setStatus('Trợ lý AI hiện chưa được kích hoạt hoặc chưa cấu hình API key.', true);
        }
      } catch {
        // Ignore status check errors so chat fallback still behaves normally
      }
    }

    function setOpen(nextOpen, restoreFocus) {
      isOpen = Boolean(nextOpen);
      panel.hidden = !isOpen;
      toggleBtn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
      persist();
      if (isOpen) {
        renderMessages();
        refreshStatus();
        setTimeout(() => {
          if (typeof input.focus === 'function') input.focus();
        }, 0);
      } else if (restoreFocus && typeof toggleBtn.focus === 'function') {
        toggleBtn.focus();
      }
    }

    function wipeSessionChat(hideWidget) {
      messages = [];
      currentUserId = null;
      currentRoles = [];
      currentQuota = null;
      chatReady = true;
      statusFetched = false;
      safeClearStorage();
      setStatus('', false);
      renderMessages();
      if (hideWidget) {
        setOpen(false, false);
        root.hidden = true;
      }
    }

    function syncComposerLock() {
      sendBtn.disabled = isSubmitting || !chatReady;
      input.readOnly = isSubmitting || !chatReady;
    }

    async function handleSend() {
      if (isSubmitting || !currentUserId || !chatReady) return;
      const text = input.value.trim();
      if (!text) return;

      const contextPayload = messages
        .filter(m => !m.isError && (m.role === 'user' || m.role === 'assistant'))
        .slice(-MAX_CONTEXT_SENT)
        .map(m => ({ role: m.role, content: m.content }));

      messages.push({ role: 'user', content: text });
      if (messages.length > MAX_STORED_MESSAGES) messages = messages.slice(-MAX_STORED_MESSAGES);
      input.value = '';
      renderMessages();
      persist();

      isSubmitting = true;
      syncComposerLock();
      setStatus('Đang tra cứu dữ liệu theo quyền...', false);

      try {
        if (global.pmfIdleLogout && typeof global.pmfIdleLogout.recordActivity === 'function') {
          global.pmfIdleLogout.recordActivity(true);
        }
        const res = await global.pmfApi.requestRaw('/api/v1/chat', {
          method: 'POST',
          body: {
            message: text,
            context: contextPayload,
          },
        });
        const data = res && res.data ? res.data : {};
        if (res && res.meta && res.meta.quota) {
          currentQuota = res.meta.quota;
          updateRoleHint();
        }
        messages.push({
          role: 'assistant',
          content: data.answer || 'Chưa nhận được nội dung phản hồi.',
        });
        if (messages.length > MAX_STORED_MESSAGES) messages = messages.slice(-MAX_STORED_MESSAGES);
        setStatus('', false);
        renderMessages();
        persist();
      } catch (err) {
        const friendly = global.pmfApi && typeof global.pmfApi.formatApiError === 'function'
          ? global.pmfApi.formatApiError(err)
          : (err && err.message ? err.message : 'Không thể xử lý yêu cầu.');
        setStatus(friendly, true);
        messages.push({
          role: 'assistant',
          content: friendly,
          isError: true,
        });
        renderMessages();
        persist();
      } finally {
        isSubmitting = false;
        syncComposerLock();
      }
    }

    toggleBtn.addEventListener('click', function () {
      setOpen(!isOpen, false);
    });

    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        setOpen(false, true);
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener('click', function () {
        messages = [];
        setStatus('', false);
        renderMessages();
        persist();
      });
    }

    panel.addEventListener('keydown', function (evt) {
      if (evt.key === 'Escape') {
        evt.preventDefault();
        setOpen(false, true);
      }
    });

    input.addEventListener('keydown', function (evt) {
      if (evt.key === 'Enter' && !evt.shiftKey) {
        evt.preventDefault();
        handleSend();
      }
    });

    form.addEventListener('submit', function (evt) {
      evt.preventDefault();
      handleSend();
    });

    global.addEventListener('pmf:session-expired', function () {
      wipeSessionChat(true);
    });
    global.addEventListener('pmf:session-cleared', function () {
      wipeSessionChat(true);
    });
    global.addEventListener('storage', function (evt) {
      if (evt && evt.key === 'pmf_session_sync') {
        wipeSessionChat(true);
      }
    });

    (async function bootstrapSession() {
      try {
        const session = global.pmfApi && typeof global.pmfApi.ensureSession === 'function'
          ? await global.pmfApi.ensureSession()
          : null;
        if (!session || !session.user || !session.user.id || session.mustChangePassword) {
          wipeSessionChat(true);
          return;
        }
        currentUserId = String(session.user.id);
        currentRoles = Array.isArray(session.roles) ? session.roles : [];
        updateRoleHint();
        const saved = safeReadStorage();
        if (saved && saved.userId === currentUserId) {
          if (Array.isArray(saved.messages)) {
            messages = saved.messages.slice(-MAX_STORED_MESSAGES);
          }
          isOpen = Boolean(saved.isOpen);
        } else {
          safeClearStorage();
          messages = [];
          isOpen = false;
        }
        root.hidden = false;
        setOpen(isOpen, false);
      } catch {
        wipeSessionChat(true);
      }
    })();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initChatWidget);
  } else {
    initChatWidget();
  }
})(typeof window !== 'undefined' ? window : globalThis);
