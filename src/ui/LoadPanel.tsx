import { MillisecondLogging } from './MillisecondLogging.tsx';
import { SupportedFormats } from './SupportedFormats.tsx';
import type { LogState } from './use-log-worker.ts';

interface Props {
  log: LogState;
  onFile: (file: File) => void;
  onSample: () => void;
  onPreciseSample: () => void;
  onCancel: () => void;
}

export function LoadPanel({ log, onFile, onSample, onPreciseSample, onCancel }: Props) {
  return (
    <section aria-labelledby="load-title">
      <h2 id="load-title">1. Access log</h2>
      <div className="drop-area">
        <p>Drop one log file anywhere on this page, or:</p>
        <div className="buttons">
          <label className="button">
            Choose a file
            <input
              type="file"
              className="visually-hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = ''; // So that choosing the same file again still counts as a change.
                if (file) onFile(file);
              }}
            />
          </label>
          <button type="button" className="button secondary" onClick={onSample}>
            Try sample data
          </button>
          <button type="button" className="button secondary" onClick={onPreciseSample}>
            Try sample with milliseconds
          </button>
        </div>
        <p className="help">
          nginx, Apache, Caddy or AWS ALB, plain or <code>.gz</code>. The file is read inside this browser tab. It is
          not uploaded and not stored.
        </p>
      </div>
      <MillisecondLogging />
      <SupportedFormats />

      {log.status === 'reading' && (
        <div className="progress">
          <label htmlFor="progress">Reading {log.fileName}</label>
          <progress id="progress" value={log.bytesRead} max={log.totalBytes || 1} />
          <button type="button" className="button secondary" onClick={onCancel}>
            Cancel
          </button>
        </div>
      )}
      {log.status === 'failed' && <p className="message error">Could not read the file. {log.message}</p>}
    </section>
  );
}
