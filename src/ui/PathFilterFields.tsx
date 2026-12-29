import { useId } from 'react';

export interface PathFilterDraft {
  include: string;
  exclude: string;
}

interface Props {
  draft: PathFilterDraft;
  errors: Partial<PathFilterDraft>;
  onChange: (draft: PathFilterDraft) => void;
}

export function PathFilterFields({ draft, errors, onChange }: Props) {
  const id = useId();

  const textArea = (field: keyof PathFilterDraft, label: string, help: string) => (
    <div className="field">
      <label htmlFor={`${id}-${field}`}>{label}</label>
      <textarea
        id={`${id}-${field}`}
        rows={2}
        spellCheck={false}
        autoCapitalize="none"
        value={draft[field]}
        aria-invalid={errors[field] !== undefined}
        aria-describedby={`${id}-${field}-help`}
        onChange={(event) => onChange({ ...draft, [field]: event.target.value })}
      />
      <p id={`${id}-${field}-help`} className={errors[field] ? 'help field-error' : 'help'}>
        {errors[field] ? `Error: ${errors[field]}` : help}
      </p>
    </div>
  );

  return (
    <fieldset>
      <legend>Paths</legend>
      <p className="help">
        One prefix per line, like an nginx location: <code>/api</code> also matches <code>/apiary</code>,{' '}
        <code>/api/</code> does not. Case matters, and the query is ignored.
      </p>
      <div className="side-by-side">
        {textArea('include', 'Only these paths', 'Empty means every path.')}
        {textArea('exclude', 'Leave out these paths', 'If a path matches both, it is left out.')}
      </div>
    </fieldset>
  );
}
