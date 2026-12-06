import React from 'react';
import AppIcon from './AppIcon.jsx';
import usePageReveal from './usePageReveal.js';
import './FeaturePage.css';

function FeaturePageIntro({ icon, tone = 'violet', className = '', aside, children }) {
  const introRef = usePageReveal('.feature-page');

  return (
    <header
      ref={introRef}
      className={`feature-page-intro feature-page-intro--${tone}${className ? ` ${className}` : ''}`}
    >
      <span className="feature-page-intro__icon" aria-hidden="true">
        <AppIcon name={icon} size={25} />
      </span>
      <div className="feature-page-intro__content">{children}</div>
      {aside && <div className="feature-page-intro__aside">{aside}</div>}
    </header>
  );
}

export default FeaturePageIntro;
