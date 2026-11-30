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

  const adjective = adjectives[Math.floor(Math.random() * adjectives.length)];
  const noun = nouns[Math.floor(Math.random() * nouns.length)];
  const number = Math.floor(Math.random() * 100);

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

export function getUsernameGradient(username: string): string[] {
  // Generate consistent gradient based on username hash
  let hash = 0;
  for (let i = 0; i < username.length; i++) {
    const char = username.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit integer
  }

  const gradients = [
    ["#a855f7", "#ec4899"], // purple to pink
    ["#3b82f6", "#a855f7"], // blue to purple
    ["#10b981", "#14b8a6"], // green to teal
    ["#f97316", "#ef4444"], // orange to red
    ["#6366f1", "#a855f7"], // indigo to purple
    ["#ec4899", "#ef4444"], // pink to red
    ["#14b8a6", "#3b82f6"], // teal to blue
    ["#eab308", "#f97316"], // yellow to orange
    ["#9333ea", "#2563eb"], // purple to blue
    ["#ef4444", "#ec4899"], // red to pink
  ];

  return gradients[Math.abs(hash) % gradients.length];
}
