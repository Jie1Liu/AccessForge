export default function Loading() {
  return (
    <div className="page-stack" aria-busy="true" aria-label="Loading AccessForge">
      <div className="loading-header"><span /><span /><span /></div>
      <div className="loading-grid"><span /><span /><span /><span /></div>
      <div className="loading-panel" />
    </div>
  );
}
