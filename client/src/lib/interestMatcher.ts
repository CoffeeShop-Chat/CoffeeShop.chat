export function calculateInterestMatch(interests1: string[], interests2: string[]): number {
  if (interests1.length === 0 && interests2.length === 0) {
    return 0;
  }
  
  const set1 = new Set(interests1);
  const set2 = new Set(interests2);

  const intersection = Array.from(set1).filter(x => set2.has(x));
  const union = Array.from(new Set([...interests1, ...interests2]));
  
  return Math.round((intersection.length / union.length) * 100);
}

export function getInterestBadgeColor(interest: string): string {
  const colorMap: Record<string, string> = {
    "Technology": "bg-blue-100 text-blue-700",
    "Sports": "bg-green-100 text-green-700", 
    "Philosophy": "bg-purple-100 text-purple-700",
    "Gaming": "bg-red-100 text-red-700",
    "Music": "bg-pink-100 text-pink-700",
    "Art": "bg-orange-100 text-orange-700",
    "Books": "bg-indigo-100 text-indigo-700",
    "Travel": "bg-teal-100 text-teal-700",
    "Food": "bg-yellow-100 text-yellow-700",
    "Fitness": "bg-emerald-100 text-emerald-700"
  };
  
  return colorMap[interest] || "bg-gray-100 text-gray-700";
}

export function sortUsersByMatch(
  users: any[], 
  currentUserInterests: string[], 
  currentUserLocation?: { latitude: number; longitude: number }
): any[] {
  return users
    .map(user => ({
      ...user,
      matchPercentage: calculateInterestMatch(currentUserInterests, user.interests)
    }))
    .sort((a, b) => {
      // First sort by interest match
      if (b.matchPercentage !== a.matchPercentage) {
        return b.matchPercentage - a.matchPercentage;
      }
      
      // Then by distance if available
      if (a.distance !== undefined && b.distance !== undefined) {
        return a.distance - b.distance;
      }
      
      // Finally by last active
      return new Date(b.lastActive).getTime() - new Date(a.lastActive).getTime();
    });
}
