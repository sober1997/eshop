import { parseQuery } from './query';

describe('parseQuery', () => {
  it.each([
    ['warm waterproof jacket under $100', { text: 'warm waterproof jacket', maxPrice: 100 }],
    ['running shoes below 80 dollars', { text: 'running shoes', maxPrice: 80 }],
    ['gift for dad less than $25.50', { text: 'gift for dad', maxPrice: 25.5 }],
    ['leather bag over $200', { text: 'leather bag', minPrice: 200 }],
    ['headphones at least 50', { text: 'headphones', minPrice: 50 }],
    ['desk lamp between $20 and $40', { text: 'desk lamp', minPrice: 20, maxPrice: 40 }],
    ['sofa $300-$900', { text: 'sofa', minPrice: 300, maxPrice: 900 }],
    ['blender from 90 to 30', { text: 'blender', minPrice: 30, maxPrice: 90 }],
  ])('%s', (input, expected) => {
    expect(parseQuery(input)).toEqual(expected);
  });

  it('leaves a query without prices alone', () => {
    expect(parseQuery('  cosy   wool sweater ')).toEqual({
      text: 'cosy wool sweater',
    });
  });

  it('does not read numbers that are not prices', () => {
    expect(parseQuery('iphone 15 case')).toEqual({ text: 'iphone 15 case' });
    expect(parseQuery('size 10 boots')).toEqual({ text: 'size 10 boots' });
  });
});
