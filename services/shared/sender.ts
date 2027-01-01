// Who sends something to one of our services, for the limit on how much (its worker.ts).

/** Who sends, to count by. Of an IPv6 address only the first half: that is one connection, which has all the addresses in the other half. */
export function senderOf(address: string): string {
  if (!address.includes(':')) return address;
  const [start, end] = address.split('::').map((part) => (part ? part.split(':') : []));
  const groups = end
    ? [...start, ...Array<string>(Math.max(0, 8 - start.length - end.length)).fill('0'), ...end]
    : start;
  return groups
    .slice(0, 4)
    .map((g) => parseInt(g, 16).toString(16))
    .join(':');
}
