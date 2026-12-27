export function RunActivity() {
  return (
    <div data-run-activity className="run-activity" role="status">
      <span className="run-activity-dot" aria-hidden />
      <span>正在思考</span>
      <span className="run-activity-ellipsis" aria-hidden>
        …
      </span>
    </div>
  );
}
