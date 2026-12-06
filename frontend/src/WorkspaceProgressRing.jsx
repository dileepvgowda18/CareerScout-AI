import React from 'react';

function WorkspaceProgressRing({ value, label, emptyLabel }) {
  const hasProgress = Number.isFinite(value);
  return (
    <div
      className="workspace-progress-ring"
      style={{ '--ring-progress': `${hasProgress ? value : 0}%` }}
      role="img"
      aria-label={hasProgress ? `${label}: ${value}%` : `${label}: ${emptyLabel}`}
    >
      <span>{hasProgress ? `${value}%` : '—'}</span>
    </div>
  );
}

export default WorkspaceProgressRing;
