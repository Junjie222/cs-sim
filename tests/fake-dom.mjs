// Just enough of a page to run the replay editor's own code in node:test: elements by id, listeners that bubble to the document,
// classes, and boxes for pointer maths. Nothing is laid out or drawn.

class ClassList {
  names = new Set();
  add(...names) { for (const name of names) this.names.add(name); }
  remove(...names) { for (const name of names) this.names.delete(name); }
  contains(name) { return this.names.has(name); }
  toggle(name, force = !this.names.has(name)) { if (force) this.names.add(name); else this.names.delete(name); return force; }
}

class Target {
  listeners = new Map();
  addEventListener(type, run, options) {
    const list = this.listeners.get(type) ?? this.listeners.set(type, []).get(type);
    list.push({ run, capture: options === true || Boolean(options?.capture) });
  }
  removeEventListener(type, run) {
    const list = this.listeners.get(type);
    if (list) this.listeners.set(type, list.filter(entry => entry.run !== run));
  }
  hear(event, capture) {
    for (const entry of [...(this.listeners.get(event.type) ?? [])]) if (entry.capture === capture) entry.run.call(this, event);
    if (!capture) this[`on${event.type}`]?.(event);
  }
}

class Element extends Target {
  constructor(tag, page) {
    super();
    Object.assign(this, { tagName: tag.toUpperCase(), page, children: [], parentNode: null, style: { setProperty() {} }, dataset: {}, attributes: {},
      classList: new ClassList(), value: '', textContent: '', hidden: false, disabled: false, clientWidth: 0, clientHeight: 0 });
  }
  set className(text) { this.classList.names = new Set(text.split(/\s+/).filter(Boolean)); }
  get className() { return [...this.classList.names].join(' '); }
  get valueAsNumber() { return Number(this.value); }
  get firstChild() { return this.children[0]; }
  get isConnected() { return true; }
  setAttribute(name, value) { this.attributes[name] = String(value); if (name === 'class') this.className = String(value); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  append(...nodes) { for (const node of nodes) if (node instanceof Element) { node.remove(); node.parentNode = this; this.children.push(node); } }
  prepend(...nodes) { const rest = this.children; this.children = []; this.append(...nodes); this.children.push(...rest); }
  replaceChildren(...nodes) { for (const child of this.children) child.parentNode = null; this.children = []; this.append(...nodes); }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this); this.parentNode = null; }
  contains(other) { for (let node = other; node; node = node.parentNode) if (node === this) return true; return false; }
  // Selectors: a comma list of simple ones (tag, .class). Anything longer finds nothing.
  matches(selector) {
    return selector.split(',').map(part => part.trim()).some(part => part.startsWith('.') ? this.classList.contains(part.slice(1))
      : /^\w+$/.test(part) && this.tagName === part.toUpperCase());
  }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  closest(selector) {
    for (let node = this; node; node = node.parentNode) if (node.matches(selector)) return node;
    // The editor reaches for the row around a control of the page, which has no parents here.
    return this.parentNode || /^\[|,/.test(selector) ? null : this.page.element(`${selector} of ${this.id}`);
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: 1000, height: 20 }; }
  setPointerCapture() {}
  releasePointerCapture() {}
  scrollIntoView() {}
  focus() { this.page.document.activeElement = this; }
  blur() { if (this.page.document.activeElement === this) this.page.document.activeElement = this.page.document.body; }
  click() { this.dispatchEvent({ type: 'click' }); }
  getContext() { return new Proxy({}, { get: (_, name) => name === 'measureText' ? () => ({ width: 0 }) : () => ({ addColorStop() {} }), set: () => true }); }
  /** Fires a plain object as an event: capture on the window and document, the element and its parents, then back up. */
  dispatchEvent(given) {
    const { page } = this;
    let stopped = false;
    const event = { button: 0, pointerId: 1, clientX: 0, clientY: 0, movementX: 0, movementY: 0, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false,
      repeat: false, isTrusted: false, defaultPrevented: false, preventDefault() { event.defaultPrevented = true; }, stopPropagation() { stopped = true; }, target: this };
    for (const name of ['type', ...Object.keys(given)]) if (name !== 'isTrusted') event[name] = given[name];
    const path = [];
    for (let node = this; node; node = node.parentNode) path.push(node);
    for (const target of [page.window, page.document]) target.hear(event, true);
    for (const node of path) if (!stopped) node.hear(event, false);
    for (const target of [page.document, page.window]) if (!stopped) target.hear(event, false);
    return event;
  }
}

/** Puts `document`, `window` and friends in place for the modules under test; `restore()` takes them away again. */
export function createPage() {
  const byId = new Map();
  const page = { window: new Target(), document: new Target() };
  const make = (tag, id) => Object.assign(new Element(tag, page), id ? { id } : {});
  page.element = id => byId.get(id) ?? byId.set(id, make('div', id)).get(id);
  Object.assign(page.document, {
    body: make('body'), pointerLockElement: null, hidden: false, createElement: tag => make(tag), createElementNS: (_, tag) => make(tag),
    querySelector: () => null, querySelectorAll: () => [], hasFocus: () => false, exitPointerLock() {},
  });
  page.document.activeElement = page.document.body;
  const before = { document: globalThis.document, window: globalThis.window };
  Object.assign(globalThis, { document: page.document, window: page.window });
  page.restore = () => {
    for (const [name, value] of Object.entries(before)) if (value === undefined) delete globalThis[name]; else globalThis[name] = value;
  };
  return page;
}
