/**
 * How to open one duel from outside the Duels tab's stack:
 * `navigation.navigate('Duels', duelInDuelsTab(duelId))`.
 *
 * `initial: false` keeps the hub underneath when the Duels tab has never been
 * shown, so "Back to Duels" leads there (see chatRoute.ts for the same trap).
 */
export function duelInDuelsTab(duelId: string) {
  return {
    screen: 'Duel',
    params: {duelId},
    initial: false,
  } as const;
}
