import {questionsBelow} from './questionsBelow';

const edges = [350, 409, 468, 527, 586, 645, 704]; // seven rows of 59

describe('questionsBelow', () => {
  it('counts the questions that are not fully in view', () => {
    expect(questionsBelow(edges, 0, 634)).toBe(2);
    expect(questionsBelow(edges, 11, 634)).toBe(1); // 645: just in
    expect(questionsBelow(edges, 94, 634)).toBe(0);
  });
  it('is nothing when everything fits, and before anything is measured', () => {
    expect(questionsBelow(edges, 0, 717)).toBe(0);
    expect(questionsBelow(edges, 0, 0)).toBe(0);
    expect(questionsBelow([undefined, undefined], 0, 600)).toBe(0);
  });
  it('does not count a question for a fraction of a pixel', () => {
    expect(questionsBelow([634.6], 0, 634)).toBe(0);
  });
});
