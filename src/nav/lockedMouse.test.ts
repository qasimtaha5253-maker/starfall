import { describe, expect, it } from 'vitest';
import { LockedMouse } from './lockedMouse';

describe('captured mouse', () => {
  it('ignores the jump from the old cursor position, whenever it comes', () => {
    for (const wait of [5, 90, 3000]) {
      const m = new LockedMouse();
      m.start(1000);
      expect(m.accept(-540, 276, 1000 + wait)).toBe(false);
      expect(m.accept(4, 1, 1000 + wait + 120)).toBe(true);
    }
  });

  it('ignores a jump and its way back in the middle of a movement', () => {
    const m = new LockedMouse();
    m.start(0);
    m.accept(1, 0, 200);
    expect(m.accept(12, 0, 216)).toBe(true);
    expect(m.accept(612, 320, 232)).toBe(false);
    expect(m.accept(-600, -320, 233)).toBe(false);
    expect(m.accept(12, 0, 248)).toBe(true);
  });

  it('keeps quick flicks, also when frames are slow', () => {
    const m = new LockedMouse();
    m.start(0);
    m.accept(1, 0, 200);
    expect(m.accept(140, 40, 216)).toBe(true);
    expect(m.accept(400, 0, 316)).toBe(true);
  });

  it('does not lose a slow start', () => {
    const m = new LockedMouse();
    m.start(0);
    expect(m.accept(3, 1, 400)).toBe(true);
  });

  it('starts afresh each time the mouse is captured', () => {
    const m = new LockedMouse();
    m.start(0);
    m.accept(1, 0, 200);
    expect(m.accept(50, 0, 216)).toBe(true);
    m.start(5000);
    expect(m.accept(50, 0, 5200)).toBe(false);
  });
});
