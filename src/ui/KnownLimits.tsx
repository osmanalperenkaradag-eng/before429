export function KnownLimits() {
  return (
    <section aria-labelledby="limits-title">
      <h2 id="limits-title">Known limits</h2>
      <ul>
        <li>Ordinary logs have whole seconds, so short bursts cannot be computed exactly. That is why there are two estimates. The smaller the burst, the further off they can be. The nginx log format under “Access log” avoids this.</li>
        <li>The log shows the past. It does not show a blocked client trying again or slowing down.</li>
        <li>Many people can share one IP address, and one person can use several.</li>
        <li>nginx logs a request when it finishes, so slow requests appear later than they arrived. Logs with milliseconds correct this. Apache logs the arrival.</li>
        <li>Behind a proxy or CDN, the first field may be the proxy. Then everybody looks like one client. If the log ends in X-Forwarded-For, you can choose it under “What was read”. That header can be faked.</li>
        <li>Without a path filter, the rule covers every request in the file, images and scripts too.</li>
        <li>Hints are clues with a stated reason, not bot detection.</li>
        <li>nginx mode does not model <code>delay=</code>, several limits at once, or a full zone.</li>
      </ul>
    </section>
  );
}
