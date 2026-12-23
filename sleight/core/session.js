// The public iframe must prove it belongs to a live field before reading any data.
export async function claim(event, token, parentWindow) {
  const { data, source, origin, ports } = event;
  if (!/^[a-f0-9]{32}$/.test(token) || source !== parentWindow || !ports?.[0] ||
      data?.type !== 'sleight-hello' || data.sessionId !== token) return null;
  const response = await chrome.runtime.sendMessage({
    type: 'fp:claim-session', sessionId: token, parentOrigin: origin,
  });
  if (!response?.ok || response.field?.origin !== origin) {
    ports[0].close();
    return null;
  }
  return new Session(ports[0], response.field, data.viewportHeight);
}

export class Session extends EventTarget {
  #pending = new Map();
  #expanded = false;
  #preferred = 556;
  #sentHeight = 0;

  constructor(port, field, height) {
    super();
    this.port = port;
    this.field = Object.freeze(field);
    this.viewport = height;
    port.onmessage = ({ data }) => this.receive(data);
  }

  send(type, payload = {}) {
    this.port.postMessage({ type, ...payload });
  }

  receive(message) {
    if (message?.type === 'viewport') {
      this.viewport = message.height;
      this.resize(this.#expanded);
    } else if (message?.type === 'revealed') {
      this.dispatchEvent(new Event('revealed'));
    } else {
      this.#pending.get(message?.type)?.(message);
    }
  }

  fit(height) {
    if (this.#preferred === height) return;
    this.#preferred = height;
    if (!this.#expanded) this.resize();
  }

  resize(expanded = false) {
    this.#expanded = expanded;
    const available = Math.max(270, (Number(this.viewport) || 800) - 16);
    const height = Math.min(expanded ? 695 : this.#preferred, available);
    if (height === this.#sentHeight) return;
    this.#sentHeight = height;
    this.send('size', { height });
  }

  request(type, payload) {
    const response = type + '-result';
    if (this.#pending.has(response)) return Promise.reject(new Error('Still working. Please wait.'));
    return new Promise((resolve, reject) => {
      const done = message => {
        clearTimeout(timer);
        this.#pending.delete(response);
        if (message.ok || message.cancelled) return resolve(message);
        const reason = type === 'capture' ? 'Capture was unavailable. Try pasting a screenshot.' :
          'The page could not accept these files. Try Browse PC.';
        reject(new Error(type === 'capture' && message.error || reason));
      };
      const timer = setTimeout(() => done({ ok: false }), type === 'capture' ? 125000 : 10000);
      this.#pending.set(response, done);
      try { this.send(type, payload); }
      catch { done({ ok: false }); }
    });
  }
}
