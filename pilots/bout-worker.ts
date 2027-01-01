// Flies bouts on a thread of its own, for pilots/pool.ts, which stops the thread if a pilot never comes back.
import { parentPort, workerData } from 'node:worker_threads';
import { loadRoster } from '../tools/fights.ts';
import { flyBout, type Bout, type Entrant } from './bouts.ts';

/** `thinking`: which seat's pilot is running code now: its number and 1, or 0 for none. `seconds`: how long a fight may take. */
export interface Orders {
  entrants: Entrant[];
  thinking: Int32Array;
  seconds: number;
}

const { entrants, thinking, seconds } = workerData as Orders;
const roster = loadRoster();

parentPort!.on('message', (bout: Bout) => {
  void flyBout(
    roster,
    entrants,
    bout,
    (seat) => {
      Atomics.store(thinking, 0, seat === null ? 0 : seat + 1);
    },
    seconds,
  ).then((result) => parentPort!.postMessage(result));
});
