import {FINISHED_FOLD, foldFinished, splitDuels} from './duelSections';

type Status = 'your-turn' | 'waiting' | 'won' | 'lost' | 'draw' | 'expired';
const duel = (id: string, uiStatus: Status) => ({id, uiStatus});
const ids = (rows: {id: string}[]) => rows.map(row => row.id);

// One list headed "active duels" held finished duels too (2026-12-26). The
// website's copy of this module is tested in tests/unit/duelSections.test.ts,
// which also pins that the two copies are the same code.
describe('splitDuels', () => {
  it('in play = your turn first, then waiting; finished = everything that is over', () => {
    const {inPlay, finished} = splitDuels([
      duel('lost', 'lost'), duel('wait1', 'waiting'), duel('turn1', 'your-turn'), duel('won', 'won'),
      duel('turn2', 'your-turn'), duel('draw', 'draw'), duel('wait2', 'waiting'), duel('expired', 'expired'),
    ]);
    expect(ids(inPlay)).toEqual(['turn1', 'turn2', 'wait1', 'wait2']);
    expect(ids(finished)).toEqual(['lost', 'won', 'draw', 'expired']);
  });

  it('one lost duel is finished, and nothing is in play', () => {
    const {inPlay, finished} = splitDuels([duel('a', 'lost')]);
    expect(inPlay).toEqual([]);
    expect(ids(finished)).toEqual(['a']);
  });

  it('no duels: both empty', () => {
    expect(splitDuels([])).toEqual({inPlay: [], finished: []});
  });
});

describe('foldFinished', () => {
  const many = Array.from({length: 14}, (_, i) => duel(`f${i}`, 'won'));
  it('shows the five newest and says how many there are', () => {
    const {rows, hiddenTotal} = foldFinished(many, false);
    expect(ids(rows)).toEqual(['f0', 'f1', 'f2', 'f3', 'f4']);
    expect(hiddenTotal).toBe(14);
  });
  it('shows all of them once asked', () => {
    const {rows, hiddenTotal} = foldFinished(many, true);
    expect(rows.length).toBe(14);
    expect(hiddenTotal).toBeNull();
  });
  it('five or fewer are never folded', () => {
    expect(foldFinished(many.slice(0, 5), false)).toEqual({rows: many.slice(0, 5), hiddenTotal: null});
    expect(FINISHED_FOLD).toBe(5);
  });
});
