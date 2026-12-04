/** Two letters for the avatar square: the first letters of the label's first two words. */
export function initialsOf(label: string): string {
  const words = label.split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : label.slice(0, 2)).toUpperCase();
}
