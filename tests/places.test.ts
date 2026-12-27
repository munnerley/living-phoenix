import { describe, expect, it } from 'vitest';
import { findPlaces, type ListPlace } from '../web/src/live/conditions.ts';

const P = (name: string, kind: string, rank = 0): ListPlace => ({ name, kind, rank, x: 0, z: 0 });
const L = [P('Mesa Arts Center', 'Theater'), P('Mesa', 'City or neighborhood', 2), P('Encanto Park', 'Park'), P('Park Tower', 'Attraction'), P('Encanto', 'City or neighborhood', 2), P('Desert Mesa Park', 'Park')];
const names = (q: string, n?: number) => findPlaces(q, L, n).map((p) => p.name);

describe('the searchable place list', () => {
  it('offers the cities and neighborhoods, by name, before anything is typed', () => expect(names('')).toEqual(['Encanto', 'Mesa']));
  it('puts the exact name first, then names that start with what was typed', () => expect(names('mesa')).toEqual(['Mesa', 'Mesa Arts Center', 'Desert Mesa Park']));
  it('does not mind capitals, accents or extra spaces', () => { expect(names('  ENCANTO  park ')).toEqual(['Encanto Park']); expect(findPlaces('canon', [P('Cañon', 'Park')])).toHaveLength(1); });
  it('finds words in any order', () => expect(names('park encanto')).toEqual(['Encanto Park']));
  it('keeps to a length a person can step through', () => expect(names('e', 2)).toHaveLength(2));
  it('finds nothing where nothing matches', () => expect(names('zzz')).toEqual([]));
});
