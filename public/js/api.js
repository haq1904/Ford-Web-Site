/**
 * API Client cho Phú Mỹ Ford (v1 Contract)
 * Xử lý: JSON camelCase, Cookie HttpOnly, CSRF Token và mã lỗi chuẩn hóa.
 */

class AuthClient {
  constructor() {
    this.csrfToken = null;
    this.currentUser = null;
    this.roles = [];
    this.permissions = [];
    this.expiresAt = null;
    this.mustChangePassword = false;
  }

  /**
   * Gọi API nội bộ với chuẩn hóa header, CSRF và cookie credentials
   */
  async request(endpoint, options = {}) {
    const url = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    const headers = {
      'Accept': 'application/json',
      ...(options.headers || {})
    };

    // Tự động gắn Content-Type nếu có body
    if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(options.body);
    }

    // Tự động gắn X-CSRF-Token cho các phương thức ghi (POST, PATCH, PUT, DELETE)
    const method = (options.method || 'GET').toUpperCase();
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(method) && this.csrfToken) {
      headers['X-CSRF-Token'] = this.csrfToken;
    }

    try {
      const response = await fetch(url, {
        ...options,
        method,
        headers,
        credentials: 'include' // Gửi cookie phiên HttpOnly
      });

      // Xử lý 204 No Content (như khi logout)
      if (response.status === 204) {
        return null;
      }

      // Đọc header Retry-After nếu có (dành cho rate limit 429)
      const retryAfter = response.headers.get('Retry-After');

      const data = await response.json();

      if (!response.ok) {
        const error = new Error(data.error?.message || 'Yêu cầu không thành công.');
        error.status = response.status;
        error.code = data.error?.code || 'UNKNOWN_ERROR';
        error.details = data.error?.details || [];
        error.requestId = data.error?.requestId;
        error.retryAfter = retryAfter ? parseInt(retryAfter, 10) : null;
        throw error;
      }

      // Nếu response trả về csrfToken, lưu lại
      if (data.data?.csrfToken) {
        this.csrfToken = data.data.csrfToken;
      }

      return data.data;
    } catch (err) {
      if (err.name === 'TypeError' && err.message.includes('fetch')) {
        const netErr = new Error('Không thể kết nối đến máy chủ. Vui lòng kiểm tra mạng.');
        netErr.code = 'NETWORK_ERROR';
        netErr.status = 0;
        throw netErr;
      }
      throw err;
    }
  }

  /**
   * Đăng nhập: POST /api/v1/auth/login
   */
  async login(username, password) {
    const data = await this.request('/api/v1/auth/login', {
      method: 'POST',
      body: { username, password }
    });

    this.currentUser = data.user;
    this.roles = data.roles || [];
    this.permissions = data.permissions || [];
    this.csrfToken = data.csrfToken;
    this.expiresAt = data.expiresAt;
    this.mustChangePassword = !!data.mustChangePassword;

    return data;
  }

  /**
   * Xem phiên hiện tại: GET /api/v1/auth/me
   */
  async getMe() {
    try {
      const data = await this.request('/api/v1/auth/me', { method: 'GET' });
      this.currentUser = data.user;
      this.roles = data.roles || [];
      this.permissions = data.permissions || [];
      this.csrfToken = data.csrfToken;
      this.expiresAt = data.expiresAt;
      this.mustChangePassword = !!data.mustChangePassword;
      return data;
    } catch (err) {
      if (err.status === 401) {
        this.clearLocalState();
      }
      throw err;
    }
  }

  /**
   * Đổi mật khẩu: POST /api/v1/auth/change-password
   */
  async changePassword(currentPassword, newPassword) {
    const data = await this.request('/api/v1/auth/change-password', {
      method: 'POST',
      body: { currentPassword, newPassword }
    });
    // Đổi mật khẩu thành công sẽ thu hồi phiên server -> xóa state local
    this.clearLocalState();
    return data;
  }

  /**
   * Đăng xuất: POST /api/v1/auth/logout
   */
  async logout() {
    try {
      await this.request('/api/v1/auth/logout', {
        method: 'POST',
        body: {} // Body rỗng {} theo đúng contract
      });
    } finally {
      this.clearLocalState();
    }
  }

  clearLocalState() {
    this.currentUser = null;
    this.roles = [];
    this.permissions = [];
    this.csrfToken = null;
    this.expiresAt = null;
    this.mustChangePassword = false;
  }

  hasRole(roleCode) {
    return this.roles.includes(roleCode);
  }

  hasPermission(permCode) {
    return this.permissions.includes(permCode);
  }
}

// Khởi tạo instance toàn cục cho client
window.authClient = new AuthClient();
