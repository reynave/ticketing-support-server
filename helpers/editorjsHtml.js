'use strict';

/**
 * Renderer Editor.js JSON -> HTML + sanitizer (whitelist).
 * Dipakai di SERVER saat PUBLISH (jangan pernah percaya HTML dari client).
 * Bentuk output selaras dengan editor-test/index.html (Bootstrap 5 classes).
 */

const sanitizeHtml = require('sanitize-html');

const SANITIZE_OPTIONS = {
  allowedTags: [
    'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'ul', 'ol', 'li', 'blockquote', 'footer', 'hr', 'br',
    'table', 'thead', 'tbody', 'tr', 'th', 'td',
    'pre', 'code', 'figure', 'figcaption', 'img', 'a',
    'b', 'strong', 'i', 'em', 'u', 's', 'mark', 'span', 'div', 'label', 'input', 'iframe',
  ],
  allowedAttributes: {
    a: ['href', 'target', 'rel', 'title'],
    img: ['src', 'alt', 'width', 'height'],
    input: ['type', 'checked', 'disabled'],
    iframe: ['src', 'width', 'height', 'frameborder', 'allow', 'allowfullscreen', 'title', 'loading', 'referrerpolicy'],
    '*': ['class'],
  },
  allowedSchemes: ['http', 'https', 'mailto'],
  allowedIframeHostnames: [
    'www.youtube.com', 'youtube.com', 'youtu.be',
    'player.vimeo.com', 'vimeo.com',
    'www.loom.com', 'loom.com',
    'codepen.io', 'www.google.com', 'maps.google.com',
  ],
  allowIframeRelativeUrls: false,
  disallowedTagsMode: 'discard',
  transformTags: {
    a: (tagName, attribs) => {
      const next = { ...attribs };
      if (next.href && /^https?:/i.test(next.href)) {
        next.target = next.target || '_blank';
        next.rel = 'noopener noreferrer';
      }
      return { tagName, attribs: next };
    },
  },
};

function escapeHtml(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderBlock(block) {
  const type = block && block.type;
  const d = (block && block.data) || {};

  switch (type) {
    case 'paragraph':
      return `<p>${d.text || ''}</p>`;

    case 'header': {
      const lvl = Math.min(6, Math.max(1, parseInt(d.level, 10) || 2));
      return `<h${lvl}>${d.text || ''}</h${lvl}>`;
    }

    case 'list': {
      const tag = d.style === 'ordered' ? 'ol' : 'ul';
      const items = (Array.isArray(d.items) ? d.items : []).map((it) => {
        const text = typeof it === 'string' ? it : (it && it.content) || '';
        return `<li>${text}</li>`;
      }).join('');
      return `<${tag}>${items}</${tag}>`;
    }

    case 'checklist': {
      const items = (Array.isArray(d.items) ? d.items : []).map((it) => {
        const checked = it && it.checked ? ' checked' : '';
        const text = (it && it.text) || '';
        return `<li><label class="d-flex align-items-start gap-2"><input type="checkbox" class="form-check-input mt-1" disabled${checked}><span>${text}</span></label></li>`;
      }).join('');
      return `<ul class="list-unstyled">${items}</ul>`;
    }

    case 'quote': {
      const cite = d.caption ? `<footer class="blockquote-footer">${d.caption}</footer>` : '';
      return `<blockquote class="blockquote border-start border-3 ps-3">${d.text || ''}${cite}</blockquote>`;
    }

    case 'delimiter':
      return '<hr>';

    case 'table': {
      const rows = Array.isArray(d.content) ? d.content : [];
      if (!rows.length) return '';
      let thead = '';
      let bodyRows = rows;
      if (d.withHeadings) {
        thead = `<thead><tr>${rows[0].map((c) => `<th>${c || ''}</th>`).join('')}</tr></thead>`;
        bodyRows = rows.slice(1);
      }
      const tbody = `<tbody>${bodyRows.map((r) => `<tr>${(r || []).map((c) => `<td>${c || ''}</td>`).join('')}</tr>`).join('')}</tbody>`;
      return `<table class="table table-bordered table-sm">${thead}${tbody}</table>`;
    }

    case 'warning':
      return `<div class="alert alert-warning mb-0"><div class="fw-bold mb-1">${d.title || ''}</div><div>${d.message || ''}</div></div>`;

    case 'code':
      return `<pre class="bg-dark text-light rounded p-3"><code>${escapeHtml(d.code || '')}</code></pre>`;

    case 'embed': {
      if (d.embed) return `<div class="ratio ratio-16x9">${d.embed}</div>`;
      if (d.source) return `<p><a href="${escapeHtml(d.source)}" target="_blank" rel="noopener noreferrer">${escapeHtml(d.source)}</a></p>`;
      return '';
    }

    case 'image': {
      const file = d.file || {};
      const url = file.url || '';
      const alt = file.alt || '';
      const cap = d.caption ? `<figcaption class="figure-caption">${d.caption}</figcaption>` : '';
      return `<figure class="figure"><img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" class="figure-img img-fluid rounded">${cap}</figure>`;
    }

    case 'raw':
      return d.html || '';

    default:
      return `<!-- blok tidak dikenal: ${escapeHtml(type)} -->`;
  }
}

function normalizeEditorData(input) {
  if (!input) return { blocks: [] };
  if (typeof input === 'string') {
    try { return JSON.parse(input); } catch (e) { return { blocks: [] }; }
  }
  return input;
}

function blocksToHtml(input) {
  const data = normalizeEditorData(input);
  const blocks = Array.isArray(data.blocks) ? data.blocks : [];
  return blocks.map(renderBlock).filter(Boolean).join('\n');
}

function sanitize(html, options) {
  return sanitizeHtml(html || '', options || SANITIZE_OPTIONS);
}

function renderAndSanitize(input, options) {
  return sanitize(blocksToHtml(input), options);
}

module.exports = {
  SANITIZE_OPTIONS,
  escapeHtml,
  renderBlock,
  blocksToHtml,
  sanitize,
  renderAndSanitize,
};
