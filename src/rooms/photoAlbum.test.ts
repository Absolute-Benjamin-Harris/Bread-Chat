import { albumRows, photoGroups } from './photoAlbum';
import { Message } from './types';

// A photo in send-batch `b`.
const img = (batchId?: string) => ({ width: 100, height: 100, mimetype: 'image/jpeg', batchId });
const msg = (over: Partial<Message>): Message => ({
  eventId: 'e',
  sender: '@a:srv',
  body: '',
  ts: 0,
  mine: true,
  status: 'sent',
  ...over,
});

describe('photoGroups', () => {
  it('folds a burst (shared batch id) into its newest anchor', () => {
    const { folded, anchorGroups, memberGroup } = photoGroups([
      msg({ eventId: 'i1', image: img('b1') }),
      msg({ eventId: 'i2', image: img('b1') }),
      msg({ eventId: 'i3', image: img('b1') }),
    ]);
    expect(anchorGroups.get('i3')).toEqual(['i1', 'i2', 'i3']); // anchor = last
    expect([...folded]).toEqual(['i1', 'i2']);
    expect(memberGroup.get('i1')).toEqual(['i1', 'i2', 'i3']); // any member → whole album
  });

  it('does NOT group adjacent photos from different sends', () => {
    const { anchorGroups, folded } = photoGroups([
      msg({ eventId: 'i1', image: img('b1') }),
      msg({ eventId: 'i2', image: img('b2') }), // sent separately
    ]);
    expect(anchorGroups.size).toBe(0);
    expect(folded.size).toBe(0);
  });

  it('does not group photos without a batch id', () => {
    const { anchorGroups } = photoGroups([
      msg({ eventId: 'i1', image: img() }),
      msg({ eventId: 'i2', image: img() }),
    ]);
    expect(anchorGroups.size).toBe(0);
  });

  it('leaves a lone image alone (no album)', () => {
    const { folded, anchorGroups } = photoGroups([msg({ eventId: 'i1', image: img('b1') })]);
    expect(folded.size).toBe(0);
    expect(anchorGroups.size).toBe(0);
  });

  it('handles two separate batches independently', () => {
    const { folded, anchorGroups } = photoGroups([
      msg({ eventId: 'a1', image: img('A') }),
      msg({ eventId: 'a2', image: img('A') }),
      msg({ eventId: 't', body: 'text' }),
      msg({ eventId: 'b1', image: img('B') }),
      msg({ eventId: 'b2', image: img('B') }),
    ]);
    expect(anchorGroups.get('a2')).toEqual(['a1', 'a2']);
    expect(anchorGroups.get('b2')).toEqual(['b1', 'b2']);
    expect([...folded].sort()).toEqual(['a1', 'b1']);
  });
});

describe('albumRows', () => {
  it('lays out each count sensibly', () => {
    expect(albumRows(1)).toEqual([[0]]);
    expect(albumRows(2)).toEqual([[0, 1]]);
    expect(albumRows(3)).toEqual([[0], [1, 2]]);
    expect(albumRows(4)).toEqual([[0, 1], [2, 3]]);
    expect(albumRows(9)).toEqual([[0, 1], [2, 3]]); // 4+ all cap at a 2×2
  });
});
