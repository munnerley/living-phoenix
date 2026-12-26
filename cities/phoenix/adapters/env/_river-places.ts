import { readFileSync } from 'node:fs';
import type { Landmark, RiverAccess } from '../../../../shared/landmark.ts';

/** cities/phoenix/river-landmarks.json: the named places on the Lower Salt, and where its access points meet the water. */
export const { landmarks: LANDMARKS, access: ACCESS } = JSON.parse(readFileSync(new URL('../../river-landmarks.json', import.meta.url), 'utf8')) as { landmarks: Landmark[]; access: RiverAccess[] };
