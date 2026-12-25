// The one line under the sign-up location choice. It must stay TRUE:
// until 2026-12-25 it read "location stays on your device · hashed before it
// leaves", which the product does not do. What happens: the position is sent
// to the server, rounded there to 0.001° (about 100 m) before it is saved
// (roundCoordinate in server/routes.ts), and other people are only ever shown
// a distance worked out on a grid of about 1 km (server/locationPrivacy.ts).
// Change this sentence only together with that behaviour and PRIVACY.md.
export const LOCATION_PRIVACY_LINE =
  'your location is rounded to about 100 m before it is saved · others see only a rough distance';
