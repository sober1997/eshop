import { sanitizeDescription } from './sanitize';

describe('sanitizeDescription', () => {
  it('keeps formatting and images', () => {
    const html =
      '<h2>Specs</h2><p><strong>Warm</strong> and <em>dry</em></p><img src="https://cdn.example.com/a.jpg" alt="a" />';
    expect(sanitizeDescription(html)).toBe(html);
  });

  it('removes scripts, event handlers and javascript: links', () => {
    const html =
      '<p onclick="steal()">Hi</p><script>steal()</script><img src="x" onerror="steal()"><a href="javascript:steal()">x</a>';
    const clean = sanitizeDescription(html);
    expect(clean).not.toMatch(/script|onerror|onclick|javascript:/i);
    expect(clean).toContain('<p>Hi</p>');
  });
});
