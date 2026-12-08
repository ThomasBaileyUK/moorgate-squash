// Padel-style level model. Keep in sync with confirm_match() in supabase/schema.sql.
//
// Level runs 0.5 – 7.0. Reliability (0–100%) shows how settled a level is:
// new players move fast, established players move slowly, and results against
// reliable opponents count for more.

export const MIN_LEVEL = 0.5;
export const MAX_LEVEL = 7.0;

const round2 = (x) => Math.round(x * 100) / 100;
const clamp = (x) => Math.max(MIN_LEVEL, Math.min(MAX_LEVEL, x));

/** Probability that a player at `me` beats a player at `opp`. */
export function expected(me, opp) {
  return 1 / (1 + Math.pow(10, (opp - me) / 1.2));
}

/** Result score from player A's view: 1.0 = 3-0 win, 0.8 = 3-2 win, 0.2 = 2-3 loss, 0 = 0-3 loss. */
export function resultScore(gamesA, gamesB) {
  const margin = Math.abs(gamesA - gamesB) / (gamesA + gamesB);
  return gamesA > gamesB ? 0.75 + 0.25 * margin : 0.25 - 0.25 * margin;
}

export function kFactor(myRel, oppRel) {
  return (0.12 + 0.38 * (1 - myRel / 100)) * (0.6 + 0.4 * oppRel / 100);
}

/**
 * a, b: { level, reliability }. Returns new { level, reliability } for each.
 */
export function rateMatch(a, b, gamesA, gamesB) {
  const s = resultScore(gamesA, gamesB);
  const e = expected(a.level, b.level);
  const ka = kFactor(a.reliability, b.reliability);
  const kb = kFactor(b.reliability, a.reliability);
  // A winner never drops and a loser never rises, even when the result was closer than expected.
  const aWon = gamesA > gamesB;
  const da = aWon ? Math.max(0, ka * (s - e)) : Math.min(0, ka * (s - e));
  const db = aWon ? Math.min(0, -kb * (s - e)) : Math.max(0, -kb * (s - e));
  return {
    a: {
      level: round2(clamp(a.level + da)),
      reliability: Math.min(100, a.reliability + Math.round(4 + 8 * b.reliability / 100)),
    },
    b: {
      level: round2(clamp(b.level + db)),
      reliability: Math.min(100, b.reliability + Math.round(4 + 8 * a.reliability / 100)),
    },
  };
}

/** Self-assessment questions used at sign-up to set a starting level. */
export const ASSESSMENT = [
  {
    q: 'How long have you played squash?',
    options: [['Never / just starting', 0], ['Less than a year', 0.5], ['1–3 years', 1.0], ['3+ years', 1.5]],
  },
  {
    q: 'How often do you play?',
    options: [['Rarely', 0], ['Once or twice a month', 0.25], ['Weekly', 0.5], ['Several times a week', 0.8]],
  },
  {
    q: 'Which best describes your game?',
    options: [
      ['Learning to keep a rally going', 0],
      ['Can rally and hit length most of the time', 0.7],
      ['Use boasts, drops and volleys with control', 1.4],
      ['Construct points and play tactically under pressure', 2.1],
    ],
  },
  {
    q: 'Have you played competitively?',
    options: [['No', 0], ['Club box leagues / ladders', 0.4], ['County or league team', 0.9], ['Ranked / national level', 1.4]],
  },
];

export function levelFromAssessment(points) {
  // base 0.8, max ≈ 6.0
  return round2(Math.min(6.0, Math.max(MIN_LEVEL, 0.8 + points)));
}

export function levelLabel(level) {
  if (level < 1.5) return 'Beginner';
  if (level < 2.5) return 'Improver';
  if (level < 3.5) return 'Intermediate';
  if (level < 4.5) return 'Advanced';
  if (level < 5.5) return 'Expert';
  return 'Elite';
}

export function reliabilityLabel(r) {
  if (r < 30) return 'Provisional';
  if (r < 70) return 'Settling';
  return 'Established';
}
