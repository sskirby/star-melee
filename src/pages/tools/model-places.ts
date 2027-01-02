// Where one can be in the model gallery (src/pages/tools/model-gallery.tsx), and the address of each place there.

import { shipIdOfNow } from '../../config/old-ship-ids.ts';
import { findModel, type Model, type ModelKind } from './model-catalogue.ts';

export interface Place {
  kind: ModelKind;
  /** The one that is shown alone. */
  model?: Model;
  /** Seen from straight above, as in a fight. */
  fromAbove: boolean;
  /** Asteroids as they look when shot nearly to pieces. */
  worn: boolean;
}

/** The place that an address (from its "?") asks for. Without a kind, or with a kind or a model that isn't there, it is the first one that fits. */
export function placeAt(kinds: readonly ModelKind[], search: string): Place {
  const q = new URLSearchParams(search),
    only = q.get('only');
  return {
    ...(findModel(kinds, only && shipIdOfNow(only)) ?? { kind: kinds.find((k) => k.id === q.get('kind')) ?? kinds[0] }),
    fromAbove: q.get('view') === 'top',
    worn: q.has('worn'),
  };
}

/** The address of a place, from its "?". It keeps what else `search`, the one of now, asks for. */
export function addressOf({ kind, model, fromAbove, worn }: Place, search: string): string {
  const q = new URLSearchParams(search);
  for (const key of ['kind', 'only', 'view', 'worn']) q.delete(key);
  if (model) q.set('only', model.id);
  else q.set('kind', kind.id);
  if (fromAbove) q.set('view', 'top');
  if (worn) q.set('worn', '');
  return `?${q}`;
}

/** Whether a click on a link is for a tab or a window of its own. */
export const opensTab = (e: Pick<MouseEvent, 'ctrlKey' | 'metaKey' | 'shiftKey'>): boolean =>
  e.ctrlKey || e.metaKey || e.shiftKey;

/** The model so many places further on among its kind, from the last back to the first. */
export const neighbour = ({ models }: ModelKind, model: Model, step: number): Model =>
  models[(models.indexOf(model) + step + models.length) % models.length];
