// What the usage reports counted of the wins in gauntlets for two online. Apart from online-gauntlet.set-up.ts, as tests that want no reports use that one too.
import { counted } from '../telemetry/fakes/reports.ts';

/** The wins of runs that were counted since the reports were last cleared. */
export const countedWins = () => counted.filter((c) => c.startsWith('gauntlet/coop-won'));
