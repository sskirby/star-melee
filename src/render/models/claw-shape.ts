// The measures of the Grabber Claw that its model (src/render/models/props.ts) and its chain (src/render/fx/beams.ts) share. On their own, as
// the chain has no need of the models.

/** How many times the shot's radius a unit of the model is. */
export const CLAW_SCALE = 2;
/** Where the chain meets the claw, in the model's units: an eye behind its housing. */
export const CLAW_EYE = -0.66;
/** How high it flies: over the rocks it takes hold of, or they would hide its jaws. */
export const CLAW_HEIGHT = 16;
