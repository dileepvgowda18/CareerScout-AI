import { useCallback, useEffect, useState } from 'react';

const REVEAL_SELECTOR = [
  '.feature-page-intro__content > *',
  '.feature-page-intro__aside > *',
  '.profile-section',
  '.profile-page-nav > *',
  '.profile-form',
  '.profile-section-heading',
  '.profile-history-heading',
  '.profile-load-state',
  '.profile-showcase',
  '.profile-showcase-panel',
  '.profile-showcase-panel > *',
  '.profile-showcase-links li',
  '.profile-history-item',
  '.profile-history-summary > *',
  '.history-preview',
  '.history-preview-heading > *',
  '.history-details > div',
  '.profile-completion',
  '.profile-project-cards > article',
  '.profile-project-cards > article > *',
  '.profile-credential-item',
  '.profile-credential-item > *',
  '.recommendation-state',
  '.career-recommendation',
  '.career-card-heading > *',
  '.career-fit',
  '.career-fit > *',
  '.career-skill-grid > *',
  '.career-recommendation-prerequisites > *',
  '.career-detail-disclosure > *',
  '.career-detail-grid > *',
  '.career-roadmap > *',
  '.career-roadmap li',
  '.roadmap-phase-heading > *',
  '.career-next-steps > *',
  '.career-next-steps li',
  '.recommendation-tags > li',
  '.career-explorer',
  '.career-explorer-heading',
  '.recommendations-page .career-explorer-heading > div > *',
  '.career-explorer-filters > *',
  '.career-explorer-role',
  '.recommendations-page .career-explorer-role > *',
  '.career-explorer-detail',
  '.career-explorer-roadmap-heading > *',
  '.career-explorer-roadmap > ol > li',
  '.career-explorer-roadmap > ol > li > div > *',
  '.career-explorer-roadmap > ol > li > p',
  '.career-explorer-roadmap > ol > li .career-resource-links > li',
  '.career-project-milestone > *',
  '.career-resource-note',
  '.learning-roadmap-preview',
  '.learning-language-step',
  '.learning-language-option',
  '.learning-language-option > *',
  '.skill-language-result > *',
  '.skill-video-heading > *',
  '.skill-language-result',
  '.learning-video-loading',
  '.youtube-resource-grid > li',
  '.skill-gap-state',
  '.skill-gap-selector',
  '.skill-gap-career',
  '.skill-gap-fit',
  '.skill-gap-sequence > *',
  '.skill-gap-resources',
  '.skill-gap-demonstrated-resources',
  '.skill-gap-section-heading',
  '.learning-language-toolbar',
  '.skill-resource',
  '.skill-resource > *',
  '.skill-resource-list > *',
  '.youtube-video-link',
  '.youtube-resource-grid > li > *',
  '.job-discovery-modes',
  '.job-discovery-search',
  '.job-discovery-search-fields > *',
  '.job-discovery-search-guidance',
  '.job-discovery-source-note',
  '.job-discovery-coverage',
  '.job-discovery-partial-note',
  '.job-discovery-results',
  '.job-discovery-results-heading',
  '.job-discovery-recommendations',
  '.job-discovery-card',
  '.job-discovery-card-header > *',
  '.job-discovery-card-title > *',
  '.job-discovery-card-badges > *',
  '.job-discovery-info-grid > *',
  '.job-discovery-info-item > *',
  '.job-discovery-skill-list > li',
  '.job-discovery-list > li',
  '.job-discovery-card-section',
  '.job-discovery-card-section > *',
  '.job-discovery-section-heading',
  '.job-discovery-match-section',
  '.job-discovery-company-profile',
  '.job-discovery-state',
  '.job-discovery-location-group',
  '.job-discovery-evidence-group',
  '.job-discovery-company-group',
  '.job-discovery-compare',
  '.job-discovery-roadmap',
  '.job-discovery-roadmap li',
  '.job-discovery-result-tools > *',
  '.job-discovery-experience-counts > *',
  '.job-discovery-pagination',
  '.job-discovery-external',
  '.job-discovery-attribution',
  '.job-tracker-summary > article',
  '.job-tracker-form',
  '.job-tracker-section-heading',
  '.job-tracker-list-section',
  '.job-tracker-controls > *',
  '.job-tracker-card',
  '.job-tracker-card-header > *',
  '.job-tracker-dates > *',
  '.job-tracker-card-actions > *',
  '.job-tracker-empty > *',
  '.job-tracker-empty',
  '.job-match-form',
  '.job-match-field',
  '.job-match-results',
  '.job-match-results > *',
  '.job-match-results-header',
  '.job-match-score',
  '.job-match-score > *',
  '.job-match-metrics > *',
  '.job-match-skill-groups > *',
  '.job-match-skill-list > li',
  '.job-match-state',
  '.resume-profile-notice',
  '.resume-editor-section',
  '.resume-editor-section > *',
  '.resume-editor-heading',
  '.resume-entry',
  '.resume-entry > *',
  '.resume-preview',
  '.resume-preview-heading',
  '.resume-preview-heading > *',
  '.resume-document-section',
  '.resume-document-entry',
  '.resume-document-entry > *',
  '.resume-preview-empty',
  '.resume-document-section',
  '.learning-hub-welcome > *',
  '.learning-hub-source-note',
  '.learning-hub-overview',
  '.learning-hub-path-card',
  '.learning-hub-saved-paths',
  '.learning-hub-pathway',
  '.learning-hub-curriculum',
  '.learning-hub-module',
  '.learning-hub-topic',
  '.learning-hub-topic-grid > *',
  '.learning-hub-topic-resources',
  '.learning-hub-practice',
  '.question-bank-welcome > *',
  '.question-bank-note',
  '.question-bank-filters',
  '.question-bank-filter-grid > *',
  '.question-bank-results',
  '.question-bank-result',
  '.question-bank-detail',
  '.question-bank-detail-section',
  '.question-bank-hint',
  '.question-bank-framework',
  '.question-bank-empty',
  '.settings-section',
  '.settings-section > *',
  '.settings-section-heading',
  '.settings-theme-option',
  '.settings-account-details > *',
  '.settings-form > *',
  '.settings-theme-options > *',
  '.verification-actions > *',
  '.workspace-hero-heading > *',
  '.workspace-overview-strip > *',
  '.workspace-learning-strip > *',
  '.workspace-feature-heading',
  '.workspace-feature-card',
  '.dashboard-summary > *',
  '.dashboard-welcome-copy > *',
  '.dashboard-columns > .dashboard-section',
  '.dashboard-section',
  '.dashboard-recommendations',
  '.dashboard-activity',
  '.dashboard-section-heading',
  '.dashboard-section-heading > *',
  '.dashboard-metric',
  '.dashboard-career',
  '.dashboard-career > *',
  '.dashboard-career-heading > *',
  '.dashboard-mini-card',
  '.dashboard-mini-card > *',
  '.dashboard-empty',
  '.dashboard-disclaimer',
  '.dashboard-activity-list > li',
  '.dashboard-activity-list > li > *',
  '.dashboard-activity-list > li > div > *',
  '.dashboard-application-status',
  '.dashboard-skill-list > li',
  '.learning-dashboard-feature-grid > *',
  '.learning-dashboard-skill-list > li',
  '.interview-studio-action',
  '.interview-studio-preview',
  '.learning-pathway-overview',
  '.career-roadmap-context > *',
  '.career-roadmap-context__details > *',
  '.career-roadmap-overview > *',
  '.career-roadmap-stage',
  '.career-roadmap-stage__header > *',
  '.career-roadmap-stage__section',
  '.career-roadmap-skill-list > li',
  '.career-roadmap-topic-list > li',
  '.career-roadmap-project-list > li',
  '.career-roadmap-resource-list > li',
  '.career-roadmap-task-list > li',
  '.career-roadmap-actions > *',
  '.career-roadmap-state > *',
].join(',');

function isInViewport(element) {
  const bounds = element.getBoundingClientRect();
  const visibleBounds = {
    left: Math.max(bounds.left, 0),
    top: Math.max(bounds.top, 0),
    right: Math.min(bounds.right, window.innerWidth),
    bottom: Math.min(bounds.bottom, window.innerHeight),
  };

  for (let ancestor = element.parentElement; ancestor && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
    const style = window.getComputedStyle(ancestor);
    const clipsX = style.overflowX !== 'visible';
    const clipsY = style.overflowY !== 'visible';
    if (!clipsX && !clipsY) continue;

    const clipBounds = ancestor.getBoundingClientRect();
    if (clipsX) {
      visibleBounds.left = Math.max(visibleBounds.left, clipBounds.left);
      visibleBounds.right = Math.min(visibleBounds.right, clipBounds.right);
    }
    if (clipsY) {
      visibleBounds.top = Math.max(visibleBounds.top, clipBounds.top);
      visibleBounds.bottom = Math.min(visibleBounds.bottom, clipBounds.bottom);
    }
    if (visibleBounds.right <= visibleBounds.left || visibleBounds.bottom <= visibleBounds.top) return false;
  }

  return visibleBounds.right > visibleBounds.left && visibleBounds.bottom > visibleBounds.top;
}

function usePageReveal(rootSelector) {
  const [anchor, setAnchor] = useState(null);
  const anchorRef = useCallback((element) => setAnchor(element), []);

  useEffect(() => {
    const root = anchor?.closest(rootSelector);
    if (!root) return undefined;

    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (motionPreference.matches) return undefined;

    const targets = new Set();
    let intersectionObserver;
    let fallbackTimer;

    const revealPendingInViewport = () => {
      targets.forEach((element) => {
        if (isInViewport(element)) markVisible(element);
      });
    };

    const markVisible = (element, animate = true) => {
      element.dataset.scrollReveal = animate ? 'visible' : 'ready';
      targets.delete(element);
      intersectionObserver?.unobserve(element);
      if (!targets.size && fallbackTimer) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = undefined;
      }
    };

    const scheduleFallback = () => {
      if (fallbackTimer) window.clearTimeout(fallbackTimer);
      fallbackTimer = window.setTimeout(() => {
        fallbackTimer = undefined;
        revealPendingInViewport();
        if (targets.size) scheduleFallback();
      }, 1600);
    };

    if (!('IntersectionObserver' in window)) {
      root.querySelectorAll(REVEAL_SELECTOR).forEach((element) => markVisible(element, false));
      return undefined;
    }

    intersectionObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) markVisible(entry.target);
      });
    }, { threshold: 0, rootMargin: '0px 0px 8% 0px' });

    const observeTargets = (container) => {
      const observe = (element) => {
        if (element.dataset.scrollReveal && element.dataset.scrollReveal !== 'pending') return;
        if (!element.dataset.scrollReveal) element.dataset.scrollReveal = 'pending';
        if (targets.has(element)) return;
        targets.add(element);
        intersectionObserver.observe(element);
      };

      if (container.matches?.(REVEAL_SELECTOR)) observe(container);
      container.querySelectorAll?.(REVEAL_SELECTOR).forEach(observe);

      if (targets.size) scheduleFallback();
    };

    observeTargets(root);
    document.addEventListener('scroll', revealPendingInViewport, { capture: true, passive: true });
    window.addEventListener('resize', revealPendingInViewport, { passive: true });

    const mutationObserver = new MutationObserver((records) => {
      records.forEach((record) => {
        record.removedNodes.forEach((node) => {
          if (node.nodeType !== 1) return;
          const removedTargets = [];
          if (targets.has(node)) removedTargets.push(node);
          node.querySelectorAll?.('[data-scroll-reveal="pending"]').forEach((element) => {
            if (targets.has(element)) removedTargets.push(element);
          });
          removedTargets.forEach((element) => {
            targets.delete(element);
            intersectionObserver.unobserve(element);
          });
        });
        record.addedNodes.forEach((node) => {
          if (node.nodeType === 1) observeTargets(node);
        });
      });
      if (!targets.size && fallbackTimer) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = undefined;
      } else if (targets.size) {
        scheduleFallback();
      }
    });
    mutationObserver.observe(root, { childList: true, subtree: true });

    const revealFocusedAncestors = (event) => {
      let element = event.target;
      while (element && element !== root) {
        if (element.dataset?.scrollReveal === 'pending') markVisible(element);
        element = element.parentElement;
      }
    };
    root.addEventListener('focusin', revealFocusedAncestors);

    const revealEverything = (event) => {
      if (!event.matches) return;
      targets.forEach((element) => markVisible(element, false));
      intersectionObserver.disconnect();
      mutationObserver.disconnect();
      document.removeEventListener('scroll', revealPendingInViewport, true);
      window.removeEventListener('resize', revealPendingInViewport);
    };
    motionPreference.addEventListener?.('change', revealEverything);

    return () => {
      if (fallbackTimer) window.clearTimeout(fallbackTimer);
      root.removeEventListener('focusin', revealFocusedAncestors);
      document.removeEventListener('scroll', revealPendingInViewport, true);
      window.removeEventListener('resize', revealPendingInViewport);
      intersectionObserver.disconnect();
      mutationObserver.disconnect();
      motionPreference.removeEventListener?.('change', revealEverything);
    };
  }, [anchor, rootSelector]);

  return anchorRef;
}

export default usePageReveal;
