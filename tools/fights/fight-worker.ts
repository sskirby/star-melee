// Flies the balance tool's fights on a thread of its own (started by tools/fights/simulate.ts). It is
// sent one batch at a time, and answers with that batch's fights.
import { parentPort, workerData } from 'node:worker_threads';
import { loadConfig } from '../../src/config/config.ts';
import { readShipped } from '../../src/config/shipped-config.ts';
import { flyPairing } from './fights.ts';

export interface Orders {
  seed: number;
}
/** Some of the fights between two ships (their places in the roster): number `from` up to `to`. */
export interface Batch {
  pairing: [number, number];
  from: number;
  to: number;
}

const { seed } = workerData as Orders;
const { game, ships } = loadConfig(readShipped);

parentPort!.on('message', ({ pairing: [i, j], from, to }: Batch) => {
  parentPort!.postMessage(flyPairing(game, ships[i], ships[j], seed, from, to));
});
