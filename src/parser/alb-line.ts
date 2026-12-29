import { pathFromRequest, unescapeLogText } from './clean-path.ts';
import { badDate, badLine, type ParsedLine, QUOTED } from './parsed-line.ts';
import { parseIsoTimestamp } from './timestamp.ts';

// AWS Application Load Balancer. The fields are described at
// https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-access-logs.html

export const looksLikeAlb = (line: string) => /^(?:https?|h2|grpcs|wss?) \d{4}-\d{2}-\d{2}T/.test(line);

const LINE = new RegExp(
  [
    String.raw`^\S+ \S+ \S+ (\S+):\d+ \S+`, // type, time, load balancer, client:port, target:port
    String.raw`[-\d.]+ [-\d.]+ [-\d.]+ (\d{3}|-) \S+ -?\d+ -?\d+`, // three durations, two status codes, two sizes
    `${QUOTED} ${QUOTED}`, // request, user agent
    String.raw`\S+ \S+ \S+ ${QUOTED} ${QUOTED} ${QUOTED}`, // cipher, protocol, target group, trace, domain, certificate
  ].join(' ') + String.raw`(?: \S+ (\S+))?(?: |$)`, // rule priority, request_creation_time (field 22)
);

export function parseAlbLine(line: string): ParsedLine {
  const match = LINE.exec(line);
  if (!match) return badLine('Starts like an AWS ALB line, but the fields after that do not match');
  const [, client, status, request, userAgent, , , , createdAt] = match;

  // Field 2, "time", is when the response was made. Field 22 is when the request arrived.
  if (createdAt === undefined) return badLine('AWS ALB line without request_creation_time (field 22), so the arrival is not known');
  const time = parseIsoTimestamp(createdAt);
  if (!time) return badDate(createdAt);

  return {
    ok: true,
    format: 'aws_alb',
    client,
    timeMs: time.utcMs,
    hasMilliseconds: true,
    offsetMinutes: time.offsetMinutes,
    status: status === '-' ? 0 : Number(status),
    path: pathFromRequest(unescapeLogText(request)),
    userAgent,
    forwardedFor: null,
  };
}
