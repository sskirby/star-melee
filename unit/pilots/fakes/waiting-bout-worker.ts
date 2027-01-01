// Stands in for pilots/bout-worker.ts on a machine that is busy with something else: in each bout the first seat's pilot is at it for
// 400 ms, in which its thread doesn't run.
import { parentPort, workerData } from 'node:worker_threads';
import type { Orders } from '../../../pilots/bout-worker.ts';
import type { Bout } from '../../../pilots/bouts.ts';

const { thinking } = workerData as Orders,
  never = new Int32Array(new SharedArrayBuffer(4));

parentPort!.on('message', (bout: Bout) => {
  Atomics.store(thinking, 0, 1);
  Atomics.wait(never, 0, 0, 400);
  Atomics.store(thinking, 0, 0);
  parentPort!.postMessage(bout);
});
