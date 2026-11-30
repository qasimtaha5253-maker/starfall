import { describe, expect, it } from 'vitest';
import { ARMS, R0_LY, armDensity, armRadius, starDensity } from './milkyWayModel';
import { generateMilkyWayParticles } from './milkyWayParticles';

describe('Milky Way model', () => {
  it('puts the Sun on the Local (Orion) arm', () => {
    const local = ARMS.find((a) => a.name.startsWith('Local'))!;
    // Arm radius at the Sun's azimuth (β = 0) is within ~1 kpc of R0
    expect(Math.abs(armRadius(local, 0) - R0_LY)).toBeLessThan(3_300);
    expect(armDensity(-R0_LY, 0)).toBeGreaterThan(0.15);
  });

  it('has Perseus outside and Sagittarius–Carina inside the solar circle at β = 0', () => {
    const perseus = ARMS.find((a) => a.name === 'Perseus')!;
    const sgr = ARMS.find((a) => a.name.startsWith('Sagittarius'))!;
    expect(armRadius(perseus, 0)).toBeGreaterThan(R0_LY);
    expect(armRadius(sgr, 0)).toBeLessThan(R0_LY);
  });

  it('is brighter toward the centre and thin vertically', () => {
    expect(starDensity(0, 0, 0)).toBeGreaterThan(starDensity(-R0_LY, 0, 0));
    expect(starDensity(-R0_LY, 0, 0)).toBeGreaterThan(starDensity(-R0_LY, 0, 3_000));
    expect(starDensity(-60_000, 0, 0)).toBeLessThan(starDensity(-R0_LY, 0, 0) * 0.1);
  });

  it('generates the requested particle counts inside the disc', () => {
    const p = generateMilkyWayParticles(5_000, 1_000, 3);
    expect(p.stars.sizes.length).toBe(5_000);
    expect(p.dust.sizes.length).toBe(1_000);
    for (let i = 0; i < 5_000; i++) {
      const r = Math.hypot(p.stars.positions[i * 3], p.stars.positions[i * 3 + 1]);
      expect(r).toBeLessThan(70_000);
    }
  });
});
