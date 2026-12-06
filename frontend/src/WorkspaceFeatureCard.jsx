import React from 'react';
import AppIcon from './AppIcon.jsx';

function WorkspaceFeatureCard({
  icon,
  title,
  description,
  actionLabel = 'Explore',
  tone = 'violet',
  comingSoon = false,
  current = false,
  onClick,
}) {
  const contents = (
    <>
      <span className={`workspace-feature-icon workspace-feature-icon--${tone}`}>
        <AppIcon name={icon} size={22} />
      </span>
      <span className="workspace-feature-copy">
        <strong>{title}</strong>
        <small>{description}</small>
        {current ? (
          <span className="workspace-feature-action">Current page</span>
        ) : !comingSoon && (
          <span className="workspace-feature-action">
            {actionLabel}
            <AppIcon name="chevron" size={16} />
          </span>
        )}
      </span>
      {!comingSoon && !current && <AppIcon name="chevron" size={18} className="workspace-feature-chevron" />}
      {comingSoon && <span className="workspace-coming-soon">Coming Soon</span>}
    </>
  );

  if (comingSoon || current) {
    return (
      <article
        className={`workspace-feature-card workspace-feature-card--${comingSoon ? 'disabled' : 'current'}`}
        aria-label={`${title}, ${comingSoon ? 'Coming Soon' : 'Current page'}`}
      >
        {contents}
      </article>
    );
  }

  return (
    <button className="workspace-feature-card" type="button" onClick={onClick}>
      {contents}
    </button>
  );
}

export default WorkspaceFeatureCard;
