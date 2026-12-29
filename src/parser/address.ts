const IPV4 = /^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(?::\d{1,5})?$/;

/** Reads an IPv4 or IPv6 address and drops a port. Null for anything else, such as a host name. */
export function readAddress(entry: string): string | null {
  const text = entry.trim();
  const ipv4 = IPV4.exec(text)?.[1];
  if (ipv4) return ipv4.split('.').every((part) => Number(part) <= 255) ? ipv4 : null;

  const ipv6 = /^\[(.+)\](?::\d{1,5})?$/.exec(text)?.[1] ?? text;
  // The browser's URL reader knows every way to write an IPv6 address.
  return /^[\da-f:.]*:[\da-f:.]*$/i.test(ipv6) && URL.canParse(`http://[${ipv6}]/`) ? ipv6 : null;
}

const WITH_PORT = /^(?:(\d{1,3}(?:\.\d{1,3}){3})|\[([\da-f:.]+)\]):\d{1,5}$/i;

/**
 * "1.2.3.4:5000" to "1.2.3.4", "[2001:db8::1]:5000" to "2001:db8::1". Every connection has
 * another port, so with it one client would look like many. nginx limits by the address alone.
 */
export function withoutPort(client: string): string {
  if (!client.includes(':')) return client;
  const match = WITH_PORT.exec(client);
  return match?.[1] ?? match?.[2] ?? client;
}
