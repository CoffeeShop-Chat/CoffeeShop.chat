import {
  FAIL_CLOSED_POLICY,
  JOIN_UNAVAILABLE_MESSAGE,
  parsePublicJoinPolicy,
  readPublicJoinPolicy,
  usesLocation,
  usesCode,
  formatRadius,
  joinTitle,
  joinIntro,
  nearbyHelp,
  tooFarMessage,
  welcomeNote,
  joinRuleSummary,
  locationProblemMessage,
  isJoinRefused,
  joinRefusalAlert,
} from './joinPolicy';

const cafe = (rule: 'nearby' | 'nearby_or_code') => ({rule, venueName: 'Riverside Café', radiusMeters: 500});
const codeOnly = {rule: 'code' as const, venueName: null, radiusMeters: null};
const open = {rule: 'open' as const, venueName: null, radiusMeters: null};

describe('parsePublicJoinPolicy', () => {
  it('passes a well-formed policy through', () => {
    expect(parsePublicJoinPolicy({rule: 'nearby', venueName: 'Riverside Café', radiusMeters: 500, extra: 1})).toEqual(cafe('nearby'));
    expect(parsePublicJoinPolicy({rule: 'open', venueName: null, radiusMeters: null})).toEqual(open);
  });
  it('FAILS CLOSED to "code" on anything unexpected', () => {
    for (const bad of [null, undefined, 'open', {}, {rule: 'both'}, {rule: 1}]) {
      expect(parsePublicJoinPolicy(bad)).toEqual(FAIL_CLOSED_POLICY);
    }
    expect(FAIL_CLOSED_POLICY.rule).toBe('code');
  });
  it('fails closed when a nearby rule arrives without its venue', () => {
    expect(parsePublicJoinPolicy({rule: 'nearby', venueName: null, radiusMeters: null})).toEqual(FAIL_CLOSED_POLICY);
    expect(parsePublicJoinPolicy({rule: 'nearby_or_code', venueName: 'X', radiusMeters: '500'})).toEqual(FAIL_CLOSED_POLICY);
  });
});

// The live rule is read with readPublicJoinPolicy: anything that is not a rule
// is null, never a guessed "code". (parsePublicJoinPolicy keeps its fallback
// for the description of an unknown server on the Confirm screen.)
describe('readPublicJoinPolicy', () => {
  it('passes a well-formed rule through', () => {
    expect(readPublicJoinPolicy({rule: 'nearby', venueName: 'Riverside Café', radiusMeters: 500, extra: 1})).toEqual(cafe('nearby'));
    expect(readPublicJoinPolicy({rule: 'open', venueName: null, radiusMeters: null})).toEqual(open);
    expect(readPublicJoinPolicy({rule: 'code', venueName: null, radiusMeters: null})).toEqual(codeOnly);
  });
  it('answers null, never a made-up rule, for anything that is not a rule', () => {
    for (const bad of [null, undefined, 'open', {}, {rule: 'both'}, {rule: 1}, {data: '<html>Sign in to Wi-Fi</html>'}]) {
      expect(readPublicJoinPolicy(bad)).toBeNull();
    }
  });
  it('answers null when a nearby rule arrives without its venue', () => {
    expect(readPublicJoinPolicy({rule: 'nearby', venueName: null, radiusMeters: null})).toBeNull();
    expect(readPublicJoinPolicy({rule: 'nearby_or_code', venueName: 'X', radiusMeters: '500'})).toBeNull();
  });
});

describe('the words shown when the rule cannot be read', () => {
  it('say what happened and what to do, and do not mention invitations', () => {
    expect(JOIN_UNAVAILABLE_MESSAGE).toBe("We couldn't reach the server. Check your connection and try again.");
    expect(JOIN_UNAVAILABLE_MESSAGE).not.toMatch(/invit|code/i);
  });
});

describe('helpers', () => {
  it('classify rules', () => {
    const all = ['open', 'code', 'nearby', 'nearby_or_code'] as const;
    expect(all.filter(usesLocation)).toEqual(['nearby', 'nearby_or_code']);
    expect(all.filter(usesCode)).toEqual(['code', 'nearby_or_code']);
  });
  it('formatRadius: metres below 1 km, one-decimal kilometres from 1 km', () => {
    expect(formatRadius(200)).toBe('200 m');
    expect(formatRadius(999)).toBe('999 m');
    expect(formatRadius(1000)).toBe('1.0 km');
    expect(formatRadius(2500)).toBe('2.5 km');
  });
});

describe('copy', () => {
  it('title and intro per rule', () => {
    expect(joinTitle(codeOnly)).toBe("You're invited");
    expect(joinTitle(cafe('nearby'))).toBe('Join Riverside Café');
    expect(joinIntro(codeOnly)).toBe('CoffeeShop is invite-only during the beta. Enter the code you were given to continue.');
    expect(joinIntro(cafe('nearby'))).toBe('This server is for people at Riverside Café. If you are there now, you can join straight away.');
    expect(joinIntro(cafe('nearby_or_code'))).toBe(
      'This server is for people at Riverside Café. If you are there now, you can join straight away. Otherwise you need an invitation code.',
    );
  });
  it('nearbyHelp names the distance and the venue', () => {
    expect(nearbyHelp(cafe('nearby'))).toBe('We check once that you are within 500 m of Riverside Café. Your exact position is not kept.');
  });
  it('tooFarMessage mentions a code only when a code can be used', () => {
    expect(tooFarMessage(cafe('nearby_or_code'))).toBe(
      'You need to be within 500 m of Riverside Café to join without a code. Try again when you are there.',
    );
    expect(tooFarMessage(cafe('nearby'))).toBe('You need to be within 500 m of Riverside Café to join. Try again when you are there.');
  });
  it('welcomeNote per rule', () => {
    expect(welcomeNote(open)).toBeNull();
    expect(welcomeNote(codeOnly)).toBe("The beta is invitation-only — you'll enter your code next, or you can request one.");
    expect(welcomeNote(cafe('nearby'))).toBe('Join when you are at Riverside Café.');
    expect(welcomeNote(cafe('nearby_or_code'))).toBe('Join when you are at Riverside Café, or with a code.');
  });
  it('locationProblemMessage per problem and rule', () => {
    expect(locationProblemMessage('denied', cafe('nearby_or_code'))).toBe(
      "The app needs your location once to check you're nearby. Allow it in Settings, or enter a code.",
    );
    expect(locationProblemMessage('denied', cafe('nearby'))).toBe(
      "The app needs your location once to check you're nearby. Allow it in Settings and try again.",
    );
    expect(locationProblemMessage('unavailable', cafe('nearby'))).toBe("Couldn't get your location. Step outside or try again.");
    expect(locationProblemMessage('rate_limited', cafe('nearby'))).toBe('Too many attempts. Wait a minute and try again.');
    expect(locationProblemMessage('network', cafe('nearby'))).toBe("Couldn't check your location. Please try again.");
  });
  it('locationProblemMessage imprecise (approximate-only permission)', () => {
    expect(locationProblemMessage('imprecise', cafe('nearby_or_code'))).toBe(
      'This check needs your precise location. Tap Check again and allow precise location, or enter a code.',
    );
    expect(locationProblemMessage('imprecise', cafe('nearby'))).toBe(
      'This check needs your precise location. Tap Check again and allow precise location.',
    );
  });
});

describe('isJoinRefused', () => {
  it('recognises the three server refusals as apiClient reports them', () => {
    expect(isJoinRefused('403: A valid invite code is required.')).toBe(true);
    expect(isJoinRefused('403: You need to be near the venue to join this server.')).toBe(true);
    expect(isJoinRefused('403: You need to be near the venue or have a valid invite code to join this server.')).toBe(true);
  });
  it('ignores everything else', () => {
    expect(isJoinRefused('409: Username already taken')).toBe(false);
    expect(isJoinRefused('403: Forbidden')).toBe(false);
    expect(isJoinRefused(undefined)).toBe(false);
  });
});

describe('joinRefusalAlert', () => {
  const confirm = "Couldn't confirm you can join";
  it('either-rule refusal mentions the venue and the code', () => {
    expect(
      joinRefusalAlert('403: You need to be near the venue or have a valid invite code to join this server.'),
    ).toEqual({
      title: confirm,
      body: "We couldn't confirm you are near the venue, or that your invite code is still valid. Please try again.",
    });
  });
  it('nearby-only refusal mentions the venue', () => {
    expect(joinRefusalAlert('403: You need to be near the venue to join this server.')).toEqual({
      title: confirm,
      body: "We couldn't confirm you are near the venue. Please check your location again.",
    });
  });
  it('code-only refusal (and anything else) keeps the original wording', () => {
    const expected = {
      title: 'Invite code no longer valid',
      body: 'That invite code has already been used or revoked. Please enter a different code.',
    };
    expect(joinRefusalAlert('403: A valid invite code is required.')).toEqual(expected);
    expect(joinRefusalAlert('403: something else')).toEqual(expected);
    expect(joinRefusalAlert(undefined)).toEqual(expected);
  });
});

describe('joinRuleSummary', () => {
  it('says who may join, for each rule', () => {
    // The four values of the JOINING row on the design canvas (artboard 4).
    expect(joinRuleSummary({rule: 'open', venueName: null, radiusMeters: null})).toBe('Open to anyone');
    expect(joinRuleSummary({rule: 'code', venueName: null, radiusMeters: null})).toBe('Invitation code needed');
    expect(joinRuleSummary({rule: 'nearby', venueName: 'Riverside Café', radiusMeters: 500})).toBe(
      'Be near Riverside Café',
    );
    expect(joinRuleSummary({rule: 'nearby_or_code', venueName: 'Riverside Café', radiusMeters: 2500})).toBe(
      'Be near Riverside Café, or have a code',
    );
  });
});
