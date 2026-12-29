import type { ClientInfo } from '../parser/read-log.ts';

// These thresholds are guesses, not measurements. The hint text prints the numbers so the reader can judge.
const MANY_USER_AGENTS = 10;
const MIN_REQUESTS_FOR_ERRORS = 20;
const MIN_ERROR_SHARE = 0.5;
const MIN_REQUESTS_FOR_PROXY = 100;
const MIN_PROXY_SHARE = 0.5;

// CUBOT is a phone brand, not a bot.
const NAMES_ITSELF_A_BOT = /(?<!cu)bot\b|crawler|spider/i;
const SCRIPT_OR_LIBRARY =
  /^(curl|wget|python|go-http-client|java|okhttp|axios|node|undici|libwww-perl|ruby|php|guzzlehttp|apache-httpclient|postmanruntime)/i;

/** Clues about a client, each with its evidence. They never say what the client is. */
export function hintsFor(client: ClientInfo): string[] {
  const hints: string[] = [];
  const { userAgents, requests, errors4xx } = client;

  const bot = userAgents.find((agent) => NAMES_ITSELF_A_BOT.test(agent));
  if (bot) hints.push(`Calls itself “${shorten(bot)}”. Anyone can send this text.`);

  const script = userAgents.find((agent) => SCRIPT_OR_LIBRARY.test(agent));
  if (script) hints.push(`User agent “${shorten(script)}” is a tool or library name: may be a script.`);

  if (userAgents.length >= MANY_USER_AGENTS) {
    hints.push(`${MANY_USER_AGENTS} or more different user agents: may be several people behind one address.`);
  }
  if (requests >= MIN_REQUESTS_FOR_ERRORS && errors4xx / requests >= MIN_ERROR_SHARE) {
    hints.push(`${errors4xx} of ${requests} requests were answered 4xx: may be a broken client or scanning.`);
  }
  return hints;
}

/** A clue about the whole file: most requests come from one address. It changes no result. */
export function proxyHint(clients: ClientInfo[]): string | null {
  let total = 0;
  let busiest: ClientInfo | null = null;
  for (const client of clients) {
    total += client.requests;
    if (busiest === null || client.requests > busiest.requests) busiest = client;
  }
  if (busiest === null || total < MIN_REQUESTS_FOR_PROXY || busiest.requests / total <= MIN_PROXY_SHARE) return null;
  return `${busiest.requests} of ${total} requests come from ${busiest.name}. That may be a proxy or load balancer, or just one busy client.`;
}

function shorten(text: string): string {
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
}
