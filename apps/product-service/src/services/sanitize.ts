import sanitizeHtml from 'sanitize-html';

// Product descriptions come from a rich-text editor and are rendered as
// HTML on the storefront, so a seller could otherwise store a <script> or
// an onerror= handler that runs in every shopper's browser. Clean on write:
// the stored copy is safe for every client that renders it.
const options: sanitizeHtml.IOptions = {
  allowedTags: [
    ...sanitizeHtml.defaults.allowedTags,
    'img',
    'h1',
    'h2',
    'span',
    'u',
    's',
  ],
  allowedAttributes: {
    ...sanitizeHtml.defaults.allowedAttributes,
    img: ['src', 'alt', 'width', 'height'],
    '*': ['class'],
  },
  allowedSchemes: ['https', 'http', 'mailto'],
  allowedSchemesByTag: { img: ['https', 'http'] },
};

export const sanitizeDescription = (html: string) => sanitizeHtml(html, options);
