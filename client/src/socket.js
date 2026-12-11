const SESSION_KEY = "quizify.session";
const LEGACY_SESSION_KEY = "quizaws.session";
const ACK_TIMEOUT_MS = 20_000;
const MAX_RECONNECT_DELAY_MS = 15_000;

class RealtimeClient {
  constructor() {
    this.listeners = new Map();
    this.pending = new Map();
    this.socket = null;
    this.connected = false;
    this.ready = false;
    this.reconnectAttempt = 0;
    this.reconnectTimer = null;
    this.heartbeatTimer = null;
    this.lastRestoredState = null;
    this.connect();
  }

  connect() {
    if (this.socket || typeof window === "undefined") return;
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(`${protocol}//${window.location.host}/api/ws`);
    this.socket = socket;

    socket.addEventListener("open", () => {
      if (this.socket !== socket) return;
      this.connected = true;
      this.ready = false;
      this.reconnectAttempt = 0;
      this.dispatch("connect");
      this.startHeartbeat();

      const token = this.getStoredToken();
      if (token) {
        const requestId = this.newRequestId();
        this.pending.set(requestId, {
          resolve: (response) => {
            if (!response?.ok) this.clearSession();
            this.ready = true;
            this.flushPending();
          },
          timer: window.setTimeout(() => {
            this.pending.delete(requestId);
            this.clearSession();
            this.ready = true;
            this.flushPending();
          }, ACK_TIMEOUT_MS),
          resume: true,
        });
        socket.send(JSON.stringify({ type: "resume", requestId, token }));
      } else {
        this.ready = true;
        this.flushPending();
      }
    });

    socket.addEventListener("message", (event) => {
      let message;
      try {
        message = JSON.parse(event.data);
      } catch {
        this.dispatch("error", { error: "The server sent an invalid response." });
        return;
      }
      this.handleMessage(message);
    });

    socket.addEventListener("close", () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.connected = false;
      this.ready = false;
      this.stopHeartbeat();
      for (const [requestId, pending] of this.pending) {
        if (pending.resume) {
          window.clearTimeout(pending.timer);
          this.pending.delete(requestId);
        } else {
          pending.sent = false;
        }
      }
      this.dispatch("disconnect");
      this.scheduleReconnect();
    });

    socket.addEventListener("error", () => {
      this.dispatch("error", { error: "Could not connect to the game server." });
    });
  }

  handleMessage(message) {
    if (message?.type === "ack") {
      const pending = this.pending.get(message.requestId);
      if (!pending) return;
      this.pending.delete(message.requestId);
      window.clearTimeout(pending.timer);
      if (message.response?.ok) this.saveSession(message.response);
      if (pending.resume) pending.resolve(message.response);
      else pending.callback?.(message.response);
      return;
    }
    if (message?.type === "event" && typeof message.event === "string") {
      if (message.event === "session:restored") {
        this.lastRestoredState = message.payload;
      } else if (message.event === "game:ended" || message.event === "game:aborted") {
        this.clearSession();
      }
      this.dispatch(message.event, message.payload);
      return;
    }
    if (message?.type === "error") this.dispatch("error", message);
    if (message?.type === "pong") return;
  }

  emit(event, payload = {}, callback) {
    const requestId = this.newRequestId();
    const timer = window.setTimeout(() => {
      const pending = this.pending.get(requestId);
      if (!pending) return;
      this.pending.delete(requestId);
      pending.callback?.({
        ok: false,
        error: this.connected
          ? "The server did not respond. Please try again."
          : "Connection lost. Reconnecting…",
      });
    }, ACK_TIMEOUT_MS);
    this.pending.set(requestId, {
      callback,
      timer,
      message: { type: "event", event, payload, requestId },
    });
    this.flushPending();
    return requestId;
  }

  flushPending() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN || !this.ready) return;
    for (const pending of this.pending.values()) {
      if (!pending.message || pending.sent) continue;
      try {
        this.socket.send(JSON.stringify(pending.message));
      } catch {
        break;
      }
      pending.sent = true;
    }
  }

  on(event, listener) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(listener);
    if (event === "session:restored" && this.lastRestoredState) {
      listener(this.lastRestoredState);
    }
    return this;
  }

  once(event, listener) {
    const onceListener = (payload) => {
      this.off(event, onceListener);
      listener(payload);
    };
    return this.on(event, onceListener);
  }

  off(event, listener) {
    if (!this.listeners.has(event)) return this;
    if (listener) this.listeners.get(event).delete(listener);
    else this.listeners.delete(event);
    return this;
  }

  dispatch(event, payload) {
    for (const listener of this.listeners.get(event) || []) listener(payload);
  }

  getStoredToken() {
    try {
      const token = window.sessionStorage.getItem(SESSION_KEY);
      if (token) return token;
      const legacyToken = window.sessionStorage.getItem(LEGACY_SESSION_KEY);
      if (legacyToken) window.sessionStorage.setItem(SESSION_KEY, legacyToken);
      return legacyToken;
    } catch {
      return null;
    }
  }

  saveSession(response) {
    const token = response?.session?.token;
    if (!token) return;
    try {
      window.sessionStorage.setItem(SESSION_KEY, token);
      window.sessionStorage.removeItem(LEGACY_SESSION_KEY);
    } catch {
      this.dispatch("error", { error: "This browser cannot save the game session." });
    }
  }

  clearSession() {
    try {
      window.sessionStorage.removeItem(SESSION_KEY);
      window.sessionStorage.removeItem(LEGACY_SESSION_KEY);
    } catch {
      // Session storage is optional; the server still expires sessions.
    }
    this.lastRestoredState = null;
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = window.setInterval(() => {
      if (this.socket?.readyState === WebSocket.OPEN) {
        this.socket.send(JSON.stringify({ type: "ping" }));
      }
    }, 30_000);
  }

  stopHeartbeat() {
    if (this.heartbeatTimer) window.clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  scheduleReconnect() {
    if (this.reconnectTimer) return;
    const delay = Math.min(500 * (2 ** this.reconnectAttempt), MAX_RECONNECT_DELAY_MS);
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay + Math.floor(Math.random() * 300));
  }

  newRequestId() {
    return window.crypto?.randomUUID?.() ||
      `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

export const socket = new RealtimeClient();
