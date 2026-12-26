import { pickerHeight, pickerWidth } from './layout.js';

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
  return new Session(ports[0], response.field, data.viewportHeight, data.viewportWidth);
}

export class Session extends EventTarget {
  #pending = new Map();
  #expanded = false;
  #pane = false;
  #sent = '';

  constructor(port, field, height, width) {
    super();
    this.port = port;
    this.field = Object.freeze(field);
    this.viewport = { height, width };
    port.onmessage = ({ data }) => this.receive(data);
  }

  send(type, payload = {}) {
    this.port.postMessage({ type, ...payload });
  }

  receive(message) {
    if (message?.type === 'viewport') {
      this.viewport = { height: message.height, width: message.width };
      this.#size();
    } else if (message?.type === 'revealed') {
      this.dispatchEvent(new Event('revealed'));
    } else {
      this.#pending.get(message?.type)?.(message);
    }
  }

  // Dialogs with their own workspace use the taller panel while they are open.
  resize(expanded = false) {
    this.#expanded = expanded;
    this.#size();
  }

  // The bridge owns the width. Returns true when the frame is about to change,
  // so its own resize event follows. A narrow page keeps the frame as it is.
  pane(on) {
    this.#pane = on === true;
    const { width } = this.viewport;
    return this.#size() && pickerWidth(width, true) !== pickerWidth(width);
  }

  #size() {
    const height = pickerHeight(this.viewport.height, this.#expanded);
    const next = height + ':' + this.#pane;
    if (next === this.#sent) return false;
    this.#sent = next;
    this.send('size', { height, pane: this.#pane });
    return true;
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
