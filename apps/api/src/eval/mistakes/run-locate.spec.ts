import { randomHit } from './run-locate';

describe('randomHit', () => {
  it('is right / n for one pick', () => {
    expect(randomHit(4, 1, 1)).toBeCloseTo(0.25);
    expect(randomHit(10, 3, 1)).toBeCloseTo(0.3);
  });

  it('counts picking 3 without replacement', () => {
    // 1 right among 21: 3/21.
    expect(randomHit(21, 1, 3)).toBeCloseTo(3 / 21);
    // 2 right among 5: 1 - C(3,3)/C(5,3) = 1 - 1/10.
    expect(randomHit(5, 2, 3)).toBeCloseTo(0.9);
  });

  it('is certain when every candidate is picked', () => {
    expect(randomHit(3, 1, 3)).toBe(1);
    expect(randomHit(2, 1, 3)).toBe(1);
    expect(randomHit(2, 0, 3)).toBe(0);
  });
});
