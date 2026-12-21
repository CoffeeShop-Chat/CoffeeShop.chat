// Read bytes in batches and accept only direct indices. Each valid index
// corresponds to exactly one byte value, including for the 0–99 suffix.
function pickIndex(count: number): number {
  if (count < 1 || count > 256) throw new RangeError("Expected 1–256 choices");
  const bytes = new Uint8Array(32);
  for (;;) {
    for (const value of crypto.getRandomValues(bytes)) {
      if (value < count) return value;
    }
  }
}

export function generateUsername(): string {
  const adjectives = [
    "Cool", "Swift", "Brave", "Wise", "Calm", "Bold", "Quick", "Bright", 
    "Smart", "Kind", "Wild", "Free", "Pure", "Strong", "Sharp", "Fast",
    "Epic", "Clever", "Mystic", "Noble", "Fierce", "Gentle", "Silent", "Magic"
  ];
  
  const nouns = [
    "Penguin", "Fox", "Eagle", "Wolf", "Tiger", "Dragon", "Phoenix", "Falcon",
    "Rabbit", "Dolphin", "Hawk", "Panther", "Lion", "Bear", "Owl", "Shark",
    "Raven", "Leopard", "Whale", "Turtle", "Butterfly", "Spider", "Snake", "Deer"
  ];
  
  const adjective = adjectives[pickIndex(adjectives.length)];
  const noun = nouns[pickIndex(nouns.length)];
  const number = pickIndex(100);

  const base = `${adjective}${noun}${number}`;
  // Ensure username is max 15 characters
  return base.substring(0, 15);
}

export function getUsernameInitials(username: string): string {
  if (!username) return "??";
  
  // Extract the adjective and noun from the username (remove numbers)
  const cleanName = username.replace(/\d+$/, "");
  
  // Find where the noun starts (look for uppercase letter after the first)
  let splitIndex = 1;
  for (let i = 1; i < cleanName.length; i++) {
    if (cleanName[i] === cleanName[i].toUpperCase()) {
      splitIndex = i;
      break;
    }
  }
  
  const adjective = cleanName.substring(0, splitIndex);
  const noun = cleanName.substring(splitIndex);
  
  return (adjective[0] || "") + (noun[0] || "");
}

export function getUsernameGradient(username: string): string {
  // Generate consistent gradient based on username hash
  let hash = 0;
  for (let i = 0; i < username.length; i++) {
    const char = username.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit integer
  }
  
  const gradients = [
    "from-purple-500 to-pink-500",
    "from-blue-500 to-purple-500", 
    "from-green-500 to-teal-500",
    "from-orange-500 to-red-500",
    "from-indigo-500 to-purple-500",
    "from-pink-500 to-red-500",
    "from-teal-500 to-blue-500",
    "from-yellow-500 to-orange-500",
    "from-purple-600 to-blue-600",
    "from-red-500 to-pink-500"
  ];
  
  return gradients[Math.abs(hash) % gradients.length];
}
