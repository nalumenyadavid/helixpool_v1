export const usd = (n: number) => `$${n.toFixed(2)}`;

export function kg(value: number): string {
  return value < 1 ? `${Math.round(value * 1000)} g` : `${value.toFixed(2)} kg`;
}

export const count = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function closingTime(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function timeLeft(iso: string, now = Date.now()): string {
  const hours = Math.floor((new Date(iso).getTime() - now) / 3_600_000);
  if (hours < 0) return 'closing now';
  if (hours < 1) return 'less than an hour left';
  if (hours < 48) return `${count(hours, 'hour')} left`;
  return `${count(Math.floor(hours / 24), 'day')} left`;
}

/** Every word typed must appear somewhere in the given text; "primers" also finds "primer". */
export function matchesSearch(query: string, ...text: string[]): boolean {
  const haystack = text.join(' ').toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => haystack.includes(word.length > 3 ? word.replace(/s$/, '') : word));
}

export const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const ugx = (usdAmount: number, rate: number) => `UGX ${(Math.round((usdAmount * rate) / 100) * 100).toLocaleString('en-GB')}`;
