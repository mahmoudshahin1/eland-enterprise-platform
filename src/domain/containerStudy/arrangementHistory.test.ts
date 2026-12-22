import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { applyMove, canUndo, isCalculated, isChanged, markSaved, resetToCalculated, sameArrangement, startSession, undo } from './arrangementHistory';
import type { Arrangement } from './containerStudyTypes';

const at = (x: number): Arrangement => ({ stuffing: 'Rolling', containers: [{ typeCode: '20STD', units: [{ unitId: 'D1', layer: 1, xMm: x, yMm: 400 }, { unitId: 'D2', layer: 1, xMm: 2000, yMm: 400 }] }] });

describe('R13-8B undo and reset to calculated', () => {
  it('starts from the calculated plan when nothing is saved; nothing to undo, nothing changed', () => {
    const s = startSession(at(500), null);
    assert.deepEqual([canUndo(s), isChanged(s), isCalculated(s)], [false, false, true]);
  });
  it('every accepted move is a step; Undo takes one back, step by step, and stops at the start', () => {
    let s = startSession(at(500), null);
    s = applyMove(s, at(700));
    s = applyMove(s, at(900));
    assert.deepEqual([canUndo(s), isChanged(s), s.present.containers[0].units[0].xMm], [true, true, 900]);
    s = undo(s);
    assert.equal(s.present.containers[0].units[0].xMm, 700);
    s = undo(s);
    assert.deepEqual([s.present.containers[0].units[0].xMm, canUndo(s), isChanged(s)], [500, false, false]);
    assert.equal(undo(s), s, 'nothing more to undo: the same state');
  });
  it('a move that changes nothing is not a step', () => {
    const s = startSession(at(500), null);
    assert.equal(applyMove(s, at(500)), s);
  });
  it('Reset to calculated puts the calculated plan back and is itself a step that Undo takes back', () => {
    let s = startSession(at(500), null);
    s = applyMove(s, at(700));
    s = resetToCalculated(s);
    assert.deepEqual([isCalculated(s), isChanged(s), canUndo(s)], [true, false, true]);
    s = undo(s);
    assert.equal(s.present.containers[0].units[0].xMm, 700, 'the manual arrangement is back');
  });
  it('a saved arrangement is what editing starts from, never the calculated plan; Reset still goes to the calculated one', () => {
    const saved = at(1500);
    let s = startSession(at(500), saved);
    assert.equal(s.present.containers[0].units[0].xMm, 1500);
    assert.deepEqual([isChanged(s), isCalculated(s)], [false, false]);
    s = resetToCalculated(s);
    assert.deepEqual([s.present.containers[0].units[0].xMm, isChanged(s), isCalculated(s)], [500, true, true], 'differs from what is saved');
  });
  it('after a save the saved arrangement is the new starting point of "changed"', () => {
    let s = startSession(at(500), null);
    s = applyMove(s, at(700));
    s = markSaved(s);
    assert.equal(isChanged(s), false);
    assert.equal(canUndo(s), true, 'the steps stay');
  });
  it('the order of units inside a container does not make two arrangements different', () => {
    const a = at(500);
    const b = at(500);
    b.containers[0].units.reverse();
    assert.equal(sameArrangement(a, b), true);
  });
  it('the history keeps at most 100 steps', () => {
    let s = startSession(at(0), null);
    for (let i = 1; i <= 130; i++) s = applyMove(s, at(i));
    assert.equal(s.past.length, 100);
  });
});
