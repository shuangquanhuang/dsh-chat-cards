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

function frameDocument(preview, token, writable, emptyLabel, language = 'en') {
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
