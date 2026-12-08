// Pure data constants — no Drizzle or Zod imports.
// Imported by shared/schema.ts (server) and client code alike.
// Keeping these separate prevents Drizzle table definitions (session_token,
// password_hash, etc.) from being pulled into client-side bundles.

export const INTERESTS = [
  "Technology",
  "Sports",
  "Science",        // Natural sciences, animals, nature
  "Philosophy",
  "Politics",       // Political questions, government, policy
  "Gaming",
  "Music",
  "Art",
  "Literature",     // Renamed from "Books" to match frontend
  "Movies",         // Films, cinema, TV shows
  "Travel",
  "Food",
  "Fitness",
  "Photography",    // Photography, cameras, visual arts
  "Anime"           // Japanese animation, manga
] as const;

export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export const TIERS = ['free', 'pro'] as const;
export const BEAN_REASONS = ['duel_earn', 'spend_pro'] as const;

// API contract version, reported by GET /api/server-info. Raise it ONLY when a
// change would break an app that is already installed (a removed or renamed
// field, a changed meaning). Adding an endpoint or an optional field does not
// count. The mobile app mirrors this value in mobile/src/types/constants.ts.
export const API_VERSION = 1;

// Badge display names, one per interest category. Display-layer ONLY — the API
// always carries the `interest` key; renaming a badge is an edit here, no migration.
export const BADGE_NAMES: Record<(typeof INTERESTS)[number], string> = {
  Technology: "Tech Genius",
  Sports: "Sports Legend",
  Science: "Science Guru",
  Philosophy: "Philosophy Sage",
  Politics: "Politics Pundit",
  Gaming: "Gaming Master",
  Music: "Music Maestro",
  Art: "Art Connoisseur",
  Literature: "Literature Laureate",
  Movies: "Movie Buff",
  Travel: "Globe Trotter",
  Food: "Food Aficionado",
  Fitness: "Fitness Champion",
  Photography: "Photography Pro",
  Anime: "Anime Otaku",
};

export const AGE_RANGES = [
  "18-25",
  "26-35",
  "36-45",
  "46+",
  "Prefer not to say"
] as const;

export const GENDERS = [
  "Male",
  "Female",
  "Other",
  "Prefer not to say"
] as const;

// Location data - Countries and their cities
export const LOCATIONS = {
  "United States": [
    "New York City",
    "Los Angeles",
    "Chicago",
    "San Francisco",
    "Boston",
    "Seattle",
    "Miami",
    "Austin",
    "Denver"
  ],
  "United Kingdom": [
    "London",
    "Manchester",
    "Edinburgh",
    "Birmingham"
  ],
  "India": [
    "Mumbai",
    "Delhi",
    "Bangalore",
    "Hyderabad",
    "Kolkata",
    "Chennai"
  ],
  "Canada": [
    "Toronto",
    "Vancouver",
    "Montreal",
    "Calgary"
  ],
  "Brazil": [
    "São Paulo",
    "Rio de Janeiro",
    "Brasília",
    "Salvador"
  ],
  "Mexico": [
    "Mexico City",
    "Guadalajara",
    "Monterrey"
  ],
  "Philippines": [
    "Metro Manila",
    "Cebu City",
    "Davao City",
    "Quezon City"
  ],
  "Australia": [
    "Sydney",
    "Melbourne",
    "Brisbane",
    "Perth"
  ],
  "Bangladesh": [
    "Dhaka",
    "Chattogram",
    "Sylhet",
    "Rajshahi",
    "Khulna",
    "Barisal"
  ]
} as const;

export type Country = keyof typeof LOCATIONS;
export type City<T extends Country = Country> = typeof LOCATIONS[T][number];

// Helper to get all countries
export const COUNTRIES = Object.keys(LOCATIONS) as Country[];

// Deprecated - kept for backwards compatibility
export const BANGLADESH_DISTRICTS = [
  "Bagerhat",
  "Bandarban",
  "Barguna",
  "Barisal",
  "Bhola",
  "Bogra",
  "Brahmanbaria",
  "Chandpur",
  "Chapai Nawabganj",
  "Chattogram",
  "Chuadanga",
  "Comilla",
  "Cox's Bazar",
  "Dhaka",
  "Dinajpur",
  "Faridpur",
  "Feni",
  "Gaibandha",
  "Gazipur",
  "Gopalganj",
  "Habiganj",
  "Jamalpur",
  "Jashore",
  "Jhalokathi",
  "Jhenaidah",
  "Joypurhat",
  "Khagrachhari",
  "Khulna",
  "Kishoreganj",
  "Kurigram",
  "Kushtia",
  "Lakshmipur",
  "Lalmonirhat",
  "Madaripur",
  "Magura",
  "Manikganj",
  "Meherpur",
  "Moulvibazar",
  "Munshiganj",
  "Mymensingh",
  "Naogaon",
  "Narail",
  "Narayanganj",
  "Narsingdi",
  "Natore",
  "Netrokona",
  "Nilphamari",
  "Noakhali",
  "Pabna",
  "Panchagarh",
  "Patuakhali",
  "Pirojpur",
  "Rajbari",
  "Rajshahi",
  "Rangamati",
  "Rangpur",
  "Satkhira",
  "Shariatpur",
  "Sherpur",
  "Sirajganj",
  "Sunamganj",
  "Sylhet",
  "Tangail",
  "Thakurgaon"
] as const;
