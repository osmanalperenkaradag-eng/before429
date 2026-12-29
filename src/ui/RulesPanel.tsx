import type { Timing } from '../engine/timing.ts';
import { type PathFilterDraft, PathFilterFields } from './PathFilterFields.tsx';
import type { DraftErrors, RuleDraft } from './rule-draft.ts';
import { RuleForm } from './RuleForm.tsx';

interface Props {
  draftA: RuleDraft;
  draftB: RuleDraft;
  errorsA: DraftErrors;
  errorsB: DraftErrors;
  isComparing: boolean;
  timing: Timing;
  /** False for a log with milliseconds: there is nothing to guess. */
  needsTiming: boolean;
  paths: PathFilterDraft;
  pathErrors: Partial<PathFilterDraft>;
  isRunning: boolean;
  onChangeA: (draft: RuleDraft) => void;
  onChangeB: (draft: RuleDraft) => void;
  onCompare: (isComparing: boolean) => void;
  onTiming: (timing: Timing) => void;
  onPaths: (paths: PathFilterDraft) => void;
  onRun: () => void;
}

export function RulesPanel(props: Props) {
  const { isComparing, timing, needsTiming, isRunning, onCompare, onTiming, onRun } = props;
  return (
    <section aria-labelledby="rules-title">
      <h2 id="rules-title" tabIndex={-1}>3. Rule</h2>
      <p>
        The starting values are an example, not advice for your API. The rule is applied to every request in the file,
        or to the paths you choose, per client address. A blocked request costs the client nothing: it uses no quota and no token.
      </p>
      <form
        id="rule-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onRun();
        }}
      >
        <div className={isComparing ? 'side-by-side' : undefined}>
          <RuleForm title={isComparing ? 'Rule A' : 'Rule'} draft={props.draftA} errors={props.errorsA} onChange={props.onChangeA} />
          {isComparing && <RuleForm title="Rule B" draft={props.draftB} errors={props.errorsB} onChange={props.onChangeB} />}
        </div>

        <label className="choice">
          <input type="checkbox" checked={isComparing} onChange={(event) => onCompare(event.target.checked)} />
          Compare with a second rule
        </label>

        <PathFilterFields draft={props.paths} errors={props.pathErrors} onChange={props.onPaths} />

        {needsTiming && (
          <fieldset>
            <legend>Timing inside a second</legend>
            <p className="help">
              The log has whole seconds, but limits work in milliseconds. Both totals are always shown; this choice sets
              the chart and the order of the clients.
            </p>
            <label className="choice">
              <input type="radio" name="timing" checked={timing === 'as-logged'} onChange={() => onTiming('as-logged')} />
              As logged: all requests of a second arrive at its start. Tends to block too many.
            </label>
            <label className="choice">
              <input type="radio" name="timing" checked={timing === 'evenly-spread'} onChange={() => onTiming('evenly-spread')} />
              Evenly spread: a client's requests are spread over the second. Tends to block too few.
            </label>
          </fieldset>
        )}

        <button type="submit" className="button" disabled={isRunning}>
          Run
        </button>
      </form>
    </section>
  );
}
