export interface Spring1D {
  pos: number;
  vel: number;
  target: number;
}

export function createSpring(initial: number, target = initial): Spring1D {
  return { pos: initial, vel: 0, target };
}

export function retargetSpring(spring: Spring1D, target: number): void {
  spring.target = target;
}

export function snapSpring(spring: Spring1D, value: number): void {
  spring.pos = value;
  spring.vel = 0;
  spring.target = value;
}

/**
 * Analytical closed-form step for a critically damped harmonic oscillator (zeta = 1.0).
 * Guaranteed unconditionally stable for any dt and preserves velocity on mid-flight retargeting.
 */
export function stepSpring(
  spring: Spring1D,
  omega: number,
  rawDt: number,
  posEps = 0.25,
  velEps = 1.0,
): boolean {
  const dt = Math.min(Math.max(rawDt, 0), 0.064);
  const delta = spring.pos - spring.target;
  if (Math.abs(delta) <= posEps && Math.abs(spring.vel) <= velEps) {
    spring.pos = spring.target;
    spring.vel = 0;
    return false;
  }
  if (dt <= 0) {
    return true;
  }

  const expTerm = Math.exp(-omega * dt);
  const c1 = delta;
  const c2 = spring.vel + omega * delta;

  const nextDelta = (c1 + c2 * dt) * expTerm;
  const nextVel = (c2 - omega * (c1 + c2 * dt)) * expTerm;

  spring.pos = spring.target + nextDelta;
  spring.vel = nextVel;

  if (Math.abs(nextDelta) <= posEps && Math.abs(nextVel) <= velEps) {
    spring.pos = spring.target;
    spring.vel = 0;
    return false;
  }
  return true;
}
