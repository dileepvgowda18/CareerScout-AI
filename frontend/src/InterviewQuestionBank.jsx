import React, { useMemo, useState } from 'react';
import FeaturePageIntro from './FeaturePageIntro.jsx';
import { careerRoles } from './careerCatalog.js';
import {
  INTERVIEW_QUESTION_CATEGORIES,
  INTERVIEW_QUESTION_DIFFICULTIES,
  interviewQuestions,
} from './interviewQuestionBank.js';
import {
  filterInterviewQuestions,
  getInterviewQuestionRoles,
  getInterviewQuestionTopics,
  getQuestionBookmarksStorageKey,
  readQuestionBookmarks,
  toggleInterviewQuestionBookmark,
  writeQuestionBookmarks,
} from './interviewQuestionBankUtils.js';
import './WorkspaceDashboard.css';
import './InterviewQuestionBank.css';

function getBrowserStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function QuestionBookmarkButton({ question, isBookmarked, onToggle, compact = false }) {
  return (
    <button
      className={`question-bank-bookmark${compact ? ' question-bank-bookmark--compact' : ''}`}
      type="button"
      aria-pressed={isBookmarked}
      aria-label={`${isBookmarked ? 'Remove bookmark for' : 'Bookmark'}: ${question.question}`}
      onClick={() => onToggle(question.id)}
    >
      <span aria-hidden="true">{isBookmarked ? '★' : '☆'}</span>
      {compact ? <span className="question-bank-sr-only">{isBookmarked ? 'Bookmarked' : 'Not bookmarked'}</span> : (isBookmarked ? 'Bookmarked' : 'Bookmark')}
    </button>
  );
}

function FilterField({ label, value, onChange, children, type = 'select', placeholder }) {
  return (
    <label className="form-field question-bank-filter-field">
      <span>{label}</span>
      {type === 'search' ? (
        <input
          type="search"
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <select value={value} onChange={(event) => onChange(event.target.value)}>
          {children}
        </select>
      )}
    </label>
  );
}

export default function InterviewQuestionBank({ user, onBackToStudio }) {
  const validQuestionIds = useMemo(
    () => new Set(interviewQuestions.map((question) => question.id)),
    [],
  );
  const [filters, setFilters] = useState({
    search: '',
    category: '',
    difficulty: '',
    topic: '',
    role: '',
  });
  const [selectedQuestionId, setSelectedQuestionId] = useState(interviewQuestions[0]?.id || '');
  const [bookmarkState, setBookmarkState] = useState(
    () => readQuestionBookmarks(getBrowserStorage(), validQuestionIds, user?.uid),
  );
  const [bookmarkAnnouncement, setBookmarkAnnouncement] = useState('');

  const topics = useMemo(() => getInterviewQuestionTopics(interviewQuestions), []);
  const availableRoles = useMemo(
    () => getInterviewQuestionRoles(interviewQuestions, careerRoles),
    [],
  );
  const matchingQuestions = useMemo(
    () => filterInterviewQuestions(interviewQuestions, filters),
    [filters],
  );
  const selectedQuestion = matchingQuestions.find((question) => question.id === selectedQuestionId)
    || matchingQuestions[0]
    || null;
  const activeFilterCount = Object.values(filters).filter(Boolean).length;

  function updateFilter(name, value) {
    setFilters((current) => ({ ...current, [name]: value }));
  }

  function clearFilters() {
    setFilters({ search: '', category: '', difficulty: '', topic: '', role: '' });
    setBookmarkAnnouncement('');
  }

  function toggleBookmark(questionId) {
    const nextIds = toggleInterviewQuestionBookmark(bookmarkState.ids, questionId);
    const result = writeQuestionBookmarks(getBrowserStorage(), nextIds, user?.uid);
    if (!result.saved) {
      setBookmarkState((current) => ({ ...current, error: result.error }));
      setBookmarkAnnouncement('');
      return;
    }

    const wasBookmarked = bookmarkState.ids.includes(questionId);
    setBookmarkState({ ids: nextIds, error: '' });
    setBookmarkAnnouncement(wasBookmarked ? 'Question removed from bookmarks.' : 'Question saved to bookmarks on this device.');
  }

  return (
    <section className="dashboard-page interview-question-bank feature-page feature-page--pink" aria-labelledby="question-bank-title">
      <FeaturePageIntro
        icon="question"
        tone="pink"
        className="question-bank-welcome"
        aside={(
          <aside className="question-bank-note" aria-label="Question bank guidance">
            <strong>Practice with your own evidence</strong>
            <span>Answer frameworks are learning aids, not scripts. For behavioral and project prompts, use STAR and describe your real contribution.</span>
          </aside>
        )}
      >
        <p className="eyebrow"><span className="eyebrow-dot" /> Career Growth / Interview Studio</p>
        <h1 id="question-bank-title">Interview Question Bank</h1>
        <p>Explore practical interview prompts for early-career roles. Use the filters to focus your practice, then review what each question is designed to assess.</p>
        <button className="small-action question-bank-back" type="button" onClick={onBackToStudio}>
          <span aria-hidden="true">←</span> Back to Interview Studio
        </button>
      </FeaturePageIntro>

      <section className="question-bank-filters" aria-labelledby="question-bank-filters-title">
        <div className="question-bank-section-heading">
          <div>
            <p className="eyebrow">Find a prompt</p>
            <h2 id="question-bank-filters-title">Search and filter</h2>
          </div>
          <button
            className="button button-secondary"
            type="button"
            onClick={clearFilters}
            disabled={activeFilterCount === 0}
          >
            Clear filters
          </button>
        </div>
        <div className="question-bank-filter-grid">
          <FilterField
            label="Search questions"
            type="search"
            value={filters.search}
            placeholder="Search text, topic, or skill"
            onChange={(value) => updateFilter('search', value)}
          />
          <FilterField label="Category" value={filters.category} onChange={(value) => updateFilter('category', value)}>
            <option value="">All categories</option>
            {INTERVIEW_QUESTION_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
          </FilterField>
          <FilterField label="Difficulty" value={filters.difficulty} onChange={(value) => updateFilter('difficulty', value)}>
            <option value="">All difficulties</option>
            {INTERVIEW_QUESTION_DIFFICULTIES.map((difficulty) => <option key={difficulty} value={difficulty}>{difficulty}</option>)}
          </FilterField>
          <FilterField label="Topic" value={filters.topic} onChange={(value) => updateFilter('topic', value)}>
            <option value="">All topics</option>
            {topics.map((topic) => <option key={topic} value={topic}>{topic}</option>)}
          </FilterField>
          <FilterField label="Career role" value={filters.role} onChange={(value) => updateFilter('role', value)}>
            <option value="">All roles</option>
            {availableRoles.map((role) => <option key={role.id} value={role.title}>{role.title}</option>)}
          </FilterField>
        </div>
        <p className="question-bank-count" role="status" aria-live="polite">
          {matchingQuestions.length} {matchingQuestions.length === 1 ? 'question' : 'questions'} match your filters
          {filters.role && ' (general questions are included)'}.
        </p>
        {bookmarkState.error && <p className="question-bank-error" role="alert">{bookmarkState.error}</p>}
        <p className="question-bank-bookmark-status" aria-live="polite">{bookmarkAnnouncement}</p>
      </section>

      {matchingQuestions.length === 0 ? (
        <section className="question-bank-empty" aria-labelledby="question-bank-empty-title">
          <span className="question-bank-empty-mark" aria-hidden="true">?</span>
          <h2 id="question-bank-empty-title">No questions match those filters</h2>
          <p>Try a broader keyword or remove one or more filters to see more interview prompts.</p>
          <button className="button button-primary" type="button" onClick={clearFilters}>Clear all filters</button>
        </section>
      ) : (
        <div className="question-bank-layout">
          <section className="question-bank-results" aria-labelledby="question-bank-results-title">
            <div className="question-bank-section-heading">
              <div>
                <p className="eyebrow">Curated practice</p>
                <h2 id="question-bank-results-title">Questions</h2>
              </div>
              <span className="question-bank-total">{matchingQuestions.length} available</span>
            </div>
            <ul className="question-bank-list">
              {matchingQuestions.map((question) => (
                <li key={question.id}>
                  <article className={`question-bank-result${selectedQuestion?.id === question.id ? ' is-selected' : ''}`}>
                    <button
                      className="question-bank-result-select"
                      type="button"
                      aria-pressed={selectedQuestion?.id === question.id}
                      onClick={() => setSelectedQuestionId(question.id)}
                    >
                      <span className="question-bank-result-labels">
                        <span>{question.category}</span>
                        <span>{question.difficulty}</span>
                      </span>
                      <strong>{question.question}</strong>
                      <span className="question-bank-result-topic">{question.topic}</span>
                    </button>
                    <QuestionBookmarkButton
                      question={question}
                      isBookmarked={bookmarkState.ids.includes(question.id)}
                      onToggle={toggleBookmark}
                      compact
                    />
                  </article>
                </li>
              ))}
            </ul>
          </section>

          {selectedQuestion && (
            <article className="question-bank-detail" aria-labelledby="question-bank-detail-title">
              <div className="question-bank-detail-heading">
                <p className="eyebrow">Question details</p>
                <QuestionBookmarkButton
                  question={selectedQuestion}
                  isBookmarked={bookmarkState.ids.includes(selectedQuestion.id)}
                  onToggle={toggleBookmark}
                />
              </div>
              <div className="question-bank-detail-labels">
                <span>{selectedQuestion.category}</span>
                <span>{selectedQuestion.difficulty}</span>
              </div>
              <h2 id="question-bank-detail-title">{selectedQuestion.question}</h2>
              <dl className="question-bank-metadata">
                <div><dt>Topic</dt><dd>{selectedQuestion.topic}</dd></div>
                <div><dt>Career roles</dt><dd>{selectedQuestion.roles.length ? selectedQuestion.roles.join(', ') : 'General - all career paths'}</dd></div>
              </dl>
              <section className="question-bank-detail-section">
                <h3>What the interviewer is evaluating</h3>
                <p>{selectedQuestion.evaluates}</p>
              </section>
              <section className="question-bank-detail-section">
                <h3>Tips for answering</h3>
                <ul>{selectedQuestion.tips.map((tip) => <li key={tip}>{tip}</li>)}</ul>
              </section>
              {selectedQuestion.hint && (
                <section className="question-bank-hint">
                  <h3>Hint</h3>
                  <p>{selectedQuestion.hint}</p>
                </section>
              )}
              <section className="question-bank-framework">
                <h3>Educational answer framework</h3>
                <p>{selectedQuestion.answerFramework}</p>
                <small>Adapt the structure to your own real coursework, projects, volunteering, or work. Do not present this example as personal experience.</small>
              </section>
            </article>
          )}
        </div>
      )}
    </section>
  );
}
