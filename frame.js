import { CHANNEL } from './protocol.js';

function previewBootstrap({ html, actions, token, channel, writable, emptyLabel }) {
  const tags = new Set(('article aside b blockquote br button caption code dd div dl dt em figcaption figure '
    + 'h1 h2 h3 h4 hr i kbd li ol p pre s section small span strong table tbody td th thead tr ul').split(' '));
  const labels = new Map(actions.map(action => [action.id, action.label]));
  const source = document.createElement('template');
  source.innerHTML = html;
  const root = document.querySelector('main');
  let count = 0;

  function copy(nodes, target, depth) {
    if (depth > 24) return;
    for (const node of nodes) {
      if (++count > 800) return;
      if (node.nodeType === Node.TEXT_NODE) {
        target.append(document.createTextNode(node.textContent));
        continue;
      }
      if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !tags.has(node.localName)) continue;
      const element = document.createElement(node.localName);
      if (node.localName === 'button') {
        const id = node.getAttribute('data-action');
        if (!labels.has(id)) continue;
        element.type = 'button';
        element.disabled = !writable;
        element.textContent = labels.get(id);
        element.addEventListener('click', event => {
          if (!event.isTrusted) return;
          parent.postMessage({ channel, token, action: id }, '*');
        });
      } else {
        copy(node.childNodes, element, depth + 1);
      }
      target.append(element);
    }
  }

  copy(source.content.childNodes, root, 0);
  if (!root.textContent.trim()) {
    const empty = document.createElement('p');
    empty.textContent = emptyLabel;
    root.append(empty);
  }
}

function richBootstrap({ html, actions, token, channel, writable, emptyLabel }) {
  const tags = new Set(('article aside b blockquote br button caption code dd details div dl dt em '
    + 'figcaption figure h1 h2 h3 h4 hr i input kbd label li ol p pre s section small span strong '
    + 'style summary table tbody td th thead tr ul').split(' '));
  const labels = new Map(actions.map(action => [action.id, action.label]));
  const source = document.createElement('template');
  source.innerHTML = html;
  const root = document.querySelector('main');
  let count = 0;

  function copyAttributes(element, node, names) {
    for (const name of names) {
      const value = node.getAttribute(name);
      if (value !== null) element.setAttribute(name, value);
    }
  }

  function copy(nodes, target, depth) {
    if (depth > 30) return;
    for (const node of nodes) {
      if (++count > 1600) return;
      if (node.nodeType === Node.TEXT_NODE) {
        target.append(document.createTextNode(node.textContent));
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.namespaceURI !== 'http://www.w3.org/1999/xhtml'
        || !tags.has(node.localName)) continue;
      if (node.localName === 'style') {
        const element = document.createElement('style');
        element.textContent = node.textContent;
        target.append(element);
        continue;
      }
      if (node.localName === 'button') {
        const id = node.getAttribute('data-action');
        if (!labels.has(id)) continue;
        const element = document.createElement('button');
        element.type = 'button';
        element.disabled = !writable;
        element.textContent = labels.get(id);
        copyAttributes(element, node, ['class', 'id', 'style', 'title']);
        for (const attribute of node.attributes) {
          if (attribute.name.startsWith('aria-')) element.setAttribute(attribute.name, attribute.value);
        }
        element.addEventListener('click', event => {
          if (!event.isTrusted) return;
          parent.postMessage({ channel, token, action: id }, '*');
        });
        target.append(element);
        continue;
      }
      if (node.localName === 'input') {
        const type = node.getAttribute('type');
        if (type !== 'radio' && type !== 'checkbox') continue;
      }
      const element = document.createElement(node.localName);
      copyAttributes(element, node, ['class', 'id', 'style', 'title', 'lang', 'dir', 'role']);
      for (const attribute of node.attributes) {
        if (attribute.name.startsWith('aria-')) element.setAttribute(attribute.name, attribute.value);
      }
      if (node.localName === 'input') {
        element.type = node.getAttribute('type');
        copyAttributes(element, node, ['name', 'value']);
        if (node.hasAttribute('checked')) {
          element.setAttribute('checked', '');
          element.checked = true;
        }
        if (node.hasAttribute('disabled')) element.setAttribute('disabled', '');
      } else if (node.localName === 'label') {
        copyAttributes(element, node, ['for']);
      } else if (node.localName === 'details') {
        if (node.hasAttribute('open')) element.setAttribute('open', '');
      } else if (node.localName === 'ol') {
        copyAttributes(element, node, ['start']);
      } else if (node.localName === 'td' || node.localName === 'th') {
        copyAttributes(element, node, ['colspan', 'rowspan', 'scope']);
      }
      copy(node.childNodes, element, depth + 1);
      target.append(element);
    }
  }

  copy(source.content.childNodes, root, 0);
  if (!root.textContent.trim()) {
    const empty = document.createElement('p');
    empty.textContent = emptyLabel;
    root.append(empty);
  }

  let lastHeight = -1;
  let queued = false;
  function report() {
    queued = false;
    const body = document.body;
    if (!body || !root) return;
    const style = getComputedStyle(body);
    const margins = (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
    const height = Math.ceil(body.scrollHeight + margins);
    if (height === lastHeight) return;
    lastHeight = height;
    parent.postMessage({ channel, token, height }, '*');
  }
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(report);
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(schedule).observe(document.body);
  window.addEventListener('load', schedule, { once: true });
  window.addEventListener('resize', schedule);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule, () => {});
  schedule();
}

function richDocument(preview, token, writable, emptyLabel, language = 'en') {
  const payload = JSON.stringify({
    html: preview.html,
    actions: preview.actions.map(({ id, label }) => ({ id, label })),
    channel: CHANNEL, token, writable, emptyLabel,
  }).replaceAll('<', '\\u003c');
  const csp = "default-src 'none'; script-src 'nonce-" + token + "'; style-src 'unsafe-inline'; "
    + "img-src data:; font-src data:; media-src data:; base-uri 'none'; form-action 'none'";
  return `<!doctype html><html lang="${language === 'zh' ? 'zh' : 'en'}"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${csp}">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      :root { color-scheme: light dark; font: 14px system-ui, sans-serif; }
      html, body { margin: 0; }
      body { background: Canvas; color: CanvasText; overflow-wrap: anywhere; }
      main { display: block; }
    </style></head><body><main></main><script nonce="${token}">
      (${richBootstrap.toString()})(${payload});
    </script></body></html>`;
}

function frameDocument(preview, token, writable, emptyLabel, language = 'en') {
  if (preview.kind === 'rich') return richDocument(preview, token, writable, emptyLabel, language);
  const payload = JSON.stringify({
    html: preview.html,
    actions: preview.actions.map(({ id, label }) => ({ id, label })),
    channel: CHANNEL, token, writable, emptyLabel,
  }).replaceAll('<', '\\u003c');
  const csp = `default-src 'none'; script-src 'nonce-${token}'; style-src 'nonce-${token}'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><html lang="${language === 'zh' ? 'zh' : 'en'}"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${csp}">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style nonce="${token}">
      :root { color-scheme: light dark; font: 14px system-ui, sans-serif; }
      body { margin: 0; padding: 12px; background: Canvas; color: CanvasText; overflow-wrap: anywhere; }
      h1, h2, h3, h4 { margin-block: .45em; } p { margin-block: .5em; }
      pre { white-space: pre-wrap; } table { border-collapse: collapse; max-width: 100%; }
      td, th { padding: .35em .55em; border: 1px solid GrayText; text-align: start; }
      button { font: inherit; padding: .4em .75em; margin: .15em .4em .15em 0; }
    </style></head><body><main></main><script nonce="${token}">
      (${previewBootstrap.toString()})(${payload});
    </script></body></html>`;
}

export { frameDocument };
