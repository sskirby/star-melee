// What happens on a certain step of a world, in the tests of online play.
import type { Fight } from '../../../src/sim/fight.ts';

/** `then` happens once, right after the world's next step. */
export function onNextStep(world: Fight, then: (w: Fight) => void): void {
  const { step } = world;
  world.step = (inputs) => {
    world.step = step;
    step.call(world, inputs);
    then(world);
  };
}

/** `then` happens each time the world has just played its step number `n` (again too, after it was put right). */
export function atStep(world: Fight, n: number, then: (w: Fight) => void): void {
  const step = world.step.bind(world);
  world.step = (inputs) => {
    step(inputs);
    if (Math.round(world.time / world.dt) === n) then(world);
  };
}

/** Where every ship of this world is, which way it points, and its energy. */
export const whereShipsAre = (w: Fight) => w.ships.map((s) => [s.x, s.y, s.angle, s.energy]);
