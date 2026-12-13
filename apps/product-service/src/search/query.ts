// Splits a natural-language search into what to match by meaning and the
// structured filters it states. "warm waterproof jacket under $100" is
// searched as "warm waterproof jacket" with sale_price <= 100.
//
// Price phrases are parsed by rules rather than by a language model: they
// follow a handful of patterns, the rules are instant and predictable, and
// a filter applied by mistake would hide good results.

export type ParsedQuery = {
  text: string;
  minPrice?: number;
  maxPrice?: number;
};

const NUMBER = String.raw`\$?\s*(\d+(?:\.\d{1,2})?)\s*(?:dollars|usd|\$)?`;

const patterns: {
  regex: RegExp;
  apply: (m: RegExpMatchArray, q: ParsedQuery) => void;
}[] = [
  {
    // between $20 and $50, from 20 to 50, $20-$50
    regex: new RegExp(
      String.raw`\b(?:between|from)\s+${NUMBER}\s+(?:and|to)\s+${NUMBER}|${NUMBER}\s*(?:-|–|to)\s*${NUMBER}(?=\s|$)`,
      'i'
    ),
    apply: (m, q) => {
      const [a, b] = [m[1] ?? m[3], m[2] ?? m[4]].map(Number);
      q.minPrice = Math.min(a, b);
      q.maxPrice = Math.max(a, b);
    },
  },
  {
    // under $100, below 100, less than 100, cheaper than 100, max 100, <100
    regex: new RegExp(
      String.raw`(?:\b(?:under|below|less than|cheaper than|up to|at most|max(?:imum)?|no more than)|<=?)\s*${NUMBER}`,
      'i'
    ),
    apply: (m, q) => {
      q.maxPrice = Number(m[1]);
    },
  },
  {
    // over $50, above 50, more than 50, at least 50, min 50, >50
    regex: new RegExp(
      String.raw`(?:\b(?:over|above|more than|at least|min(?:imum)?|starting at)|>=?)\s*${NUMBER}`,
      'i'
    ),
    apply: (m, q) => {
      q.minPrice = Number(m[1]);
    },
  },
];

export const parseQuery = (input: string): ParsedQuery => {
  const parsed: ParsedQuery = { text: input };
  let text = input;
  for (const { regex, apply } of patterns) {
    const match = text.match(regex);
    if (!match) continue;
    apply(match, parsed);
    text = text.replace(match[0], ' ');
  }
  parsed.text = text
    .replace(/\b(?:for|priced|costing|that costs?|with a price)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return parsed;
};
