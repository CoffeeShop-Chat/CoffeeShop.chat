import {ApiError} from './apiError';
import {formatCountdown, locationChoiceLabel, refusalKind, TABLES_FULL_NOTICE} from './signupHold';

describe('ApiError', () => {
  it('keeps the "<status>: <message>" text and carries what the server said', () => {
    const error = new ApiError(503, 'All tables are occupied.', 'SIGNUP_BUSY', 60);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe('503: All tables are occupied.');
    expect(error).toMatchObject({status: 503, code: 'SIGNUP_BUSY', retryAfterSeconds: 60});
  });
});

describe('refusalKind', () => {
  it("recognises the two refusals that are not the person's fault", () => {
    expect(refusalKind(new ApiError(503, 'All tables are occupied.', 'SIGNUP_BUSY'))).toBe('full');
    expect(refusalKind(new ApiError(429, 'Too many accounts created from this IP', 'SIGNUP_NETWORK_LIMIT'))).toBe('network');
  });

  it('leaves every other error to the existing alerts', () => {
    expect(refusalKind(new ApiError(503, 'Registrations are temporarily paused.'))).toBeNull();
    // An older server sends its per-address limit without a code.
    expect(refusalKind(new ApiError(429, 'Too many accounts created from this IP, please try again later.'))).toBeNull();
    expect(refusalKind(new ApiError(500, 'boom', 'SIGNUP_BUSY'))).toBeNull();
    expect(refusalKind(new Error('409: Username already taken'))).toBeNull();
    expect(refusalKind(null)).toBeNull();
    expect(refusalKind('SIGNUP_BUSY')).toBeNull();
  });
});

describe('formatCountdown', () => {
  it('shows minutes and two-digit seconds', () => {
    expect(formatCountdown(60)).toBe('1:00');
    expect(formatCountdown(42)).toBe('0:42');
    expect(formatCountdown(5)).toBe('0:05');
    expect(formatCountdown(0)).toBe('0:00');
    expect(formatCountdown(-3)).toBe('0:00');
  });
});

describe('locationChoiceLabel', () => {
  it("names the selector option in the selector's own words", () => {
    expect(locationChoiceLabel({type: 'gps'})).toBe('Use GPS Location');
    expect(locationChoiceLabel({type: 'city'})).toBe('Select Country & City');
    expect(locationChoiceLabel({type: 'none'})).toBe('No Location (Browse All)');
    expect(locationChoiceLabel(null)).toBe('No Location (Browse All)');
  });
});

it('keeps the notice wording fixed', () => {
  expect(TABLES_FULL_NOTICE).toBe("All tables are full right now. Carry on — we'll seat you as soon as one opens.");
});
