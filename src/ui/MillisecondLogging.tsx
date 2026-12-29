import { NGINX_LOG_FORMAT } from '../parser/log-format.ts';

const CONFIG = `# In the http block:
${NGINX_LOG_FORMAT}

# In the server block you want to test:
access_log /var/log/nginx/before429.log before429;
`;

/** Tells nginx users how to get a log that needs no estimates. */
export function MillisecondLogging() {
  return (
    <details id="milliseconds">
      <summary>Get one result instead of two estimates: log milliseconds in nginx</summary>
      <p>
        Ordinary logs have whole seconds. This format is nginx combined with two fields at the end, <code>$msec</code>{' '}
        and <code>$request_time</code>. Before429 reads the arrival time of each request from them.
      </p>
      <pre tabIndex={0} aria-label="nginx log format with milliseconds">{CONFIG}</pre>
      <p className="help">
        An <code>access_log</code> line in a server block replaces the ones from the http block. Repeat your old line
        next to it to keep both logs. Only requests logged after the change have milliseconds.
      </p>
    </details>
  );
}
