import { NGINX_JSON_FORMAT } from '../parser/log-format.ts';

/** Which logs can be read, which fields are used, and what their time means. */
export function SupportedFormats() {
  return (
    <details id="formats">
      <summary>Supported formats and JSON fields</summary>
      <ul>
        <li>Common Log Format, combined, and Apache vhost_combined. A site name in front of the client is skipped, with or without a port. X-Forwarded-For may be the last quoted field.</li>
        <li>
          nginx JSON, one object per line, named like nginx’s own variables. Needed: <code>remote_addr</code>,{' '}
          <code>status</code>, and a time: <code>msec</code> with <code>request_time</code>, or <code>time_iso8601</code>,
          or <code>time_local</code>. Used if present: <code>request</code> or <code>request_uri</code>,{' '}
          <code>http_user_agent</code>, <code>http_x_forwarded_for</code>.
        </li>
        <li>
          Caddy JSON with its default time and duration formats: <code>ts</code>, <code>duration</code>,{' '}
          <code>status</code>, <code>request.client_ip</code> or <code>request.remote_ip</code>, <code>request.uri</code>.
          A duration in milliseconds looks like one in seconds and cannot be noticed.
        </li>
        <li>AWS Application Load Balancer. The arrival is <code>request_creation_time</code>.</li>
        <li>
          Any of these as one <code>.gz</code> file. Limits: 2 GB unpacked, 20 million requests, 5 million different clients or paths, 65,536 characters per line.
        </li>
      </ul>
      <p>
        nginx and Caddy write a line when a request ends, so its duration is subtracted. A line in another format is
        listed as a bad line with the reason. This nginx format has every JSON field:
      </p>
      <pre tabIndex={0} aria-label="nginx JSON log format">{NGINX_JSON_FORMAT}</pre>
    </details>
  );
}
