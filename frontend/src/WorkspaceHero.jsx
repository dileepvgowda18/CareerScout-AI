import React from 'react';
import AppIcon from './AppIcon.jsx';

function WorkspaceHero({ kind, label, title, highlight, description, art, headingId, children }) {
  return (
    <section className={`workspace-hero workspace-hero--${kind}`}>
      <div className="workspace-hero-heading">
        <span className="workspace-hero-badge"><AppIcon name={kind === 'career' ? 'briefcase' : 'book'} size={15} />{label}</span>
        <h2 id={headingId}>{title} <em>{highlight}</em></h2>
        <p>{description}</p>
      </div>
      <div className={`workspace-hero-art workspace-hero-art--${kind}`} aria-hidden="true">
        <span className="workspace-art-orbit" />
        <span className="workspace-art-spark workspace-art-spark--one" />
        <span className="workspace-art-spark workspace-art-spark--two" />
        <AppIcon name={art} size={86} />
      </div>
      <div className="workspace-hero-content">{children}</div>
    </section>
  );
}

export default WorkspaceHero;
