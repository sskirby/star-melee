// Players' cameras following a fight, for the tests of what is in sight (not a test file itself).
import { Fight } from '../../../../src/sim/fight.ts';
import { followWorld, outOfSight } from '../../../../src/sim/world/framing.ts';
import type { Asteroid, Ship } from '../../../../src/sim/world/world.ts';
import type { Point } from '../../../../src/sim/space/motion.ts';

/** The middles of the four edges of what a view shows on a window of this shape. */
export function edgeMiddles({ x, y, h }: { x: number; y: number; h: number }, aspect: number): Point[] {
  return [
    { x: x - (h * aspect) / 2, y },
    { x: x + (h * aspect) / 2, y },
    { x, y: y - h / 2 },
    { x, y: y + h / 2 },
  ];
}

/**
 * Players' cameras on windows of every shape the game is played in, following
 * the ships as the renderer does, frame by frame at 60 fps.
 */
export function playerCameras(w: Fight) {
  const aspects = [3 / 4, 4 / 3, 16 / 9, 21 / 9, 32 / 9];
  const views = aspects.map((aspect) => {
    const view = { x: 0, y: 0, h: 0 };
    followWorld(view, w, w.camera, aspect, 'at once');
    return { aspect, view };
  });
  const shows = ({ aspect, view }: (typeof views)[number], a: Point & { r: number }) =>
    Math.abs(w.arena.dx(view, a)) < (view.h * aspect) / 2 + a.r && Math.abs(w.arena.dy(view, a)) < view.h / 2 + a.r;
  return {
    /** Follow the ships for one simulation step's worth of frames. */
    follow: () => {
      for (const { aspect, view } of views) followWorld(view, w, w.camera, aspect, w.dt);
    },
    /** The window shape that shows any of this asteroid, if one does. */
    seeing: (a: Asteroid) => views.find((v) => shows(v, a))?.aspect,
    /** The window shapes that show some of the arena the simulation takes to be out of sight. */
    beyondSight: () =>
      views
        .filter(({ aspect, view }) =>
          edgeMiddles(view, aspect).some((edge) => outOfSight(w.arena, w.sight, { ...edge, r: 0 })),
        )
        .map((v) => v.aspect),
    /** The height of arena the camera on this window shape shows. */
    heightOn: (aspect: number) => views.find((v) => v.aspect === aspect)!.view.h,
    /** The window shapes that show none of this ship. */
    missing: (s: Ship) => views.filter((v) => !shows(v, s)).map((v) => v.aspect),
  };
}
