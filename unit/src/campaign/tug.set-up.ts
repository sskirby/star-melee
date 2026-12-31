// The campaign's quest with a tug of war, for the tests of it.
import type { Campaign } from '../../../src/campaign/campaign.ts';

/** The tow job, with the ark where its fight is. */
export const TOW_JOB = (c: Campaign) => ({ id: 'tow-job', step: 1, at: { ...c.state.ark }, until: 9, ship: 'nova_ascendant', guards: ['chrome_raider'] });
