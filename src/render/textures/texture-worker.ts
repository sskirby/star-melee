// A Web Worker that makes texture pixels for src/render/textures/texture-jobs.ts.

import { runHere, resultBuffers, type JobReply, type JobRequest } from './texgen.ts';

/** The parts of a worker's global scope used here (the DOM typings don't describe workers). */
const scope = self as unknown as {
  onmessage: ((e: MessageEvent<JobRequest>) => void) | null;
  postMessage(msg: JobReply, transfer: Transferable[]): void;
};

scope.onmessage = (e) => {
  const { id, job } = e.data;
  try {
    const result = runHere(job);
    scope.postMessage({ id, result }, resultBuffers(result));
  } catch (err) {
    scope.postMessage(
      { id, error: String((err as Error)?.message ?? err), name: (err as Error)?.name, stack: (err as Error)?.stack },
      [],
    );
  }
};
