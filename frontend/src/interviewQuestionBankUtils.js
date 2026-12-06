import { careerRoles } from './careerCatalog.js';

export const QUESTION_BOOKMARKS_STORAGE_PREFIX = 'careerscout-interview-question-bookmarks-v1';

export function getQuestionBookmarksStorageKey(uid) {
  if (typeof uid !== 'string' || !uid.trim()) return null;
  return `${QUESTION_BOOKMARKS_STORAGE_PREFIX}:${encodeURIComponent(uid)}`;
}

export function filterInterviewQuestions(questions, filters = {}) {
  const search = typeof filters.search === 'string' ? filters.search.trim().toLocaleLowerCase('en-US') : '';

  return questions.filter((question) => {
    if (filters.category && question.category !== filters.category) return false;
    if (filters.difficulty && question.difficulty !== filters.difficulty) return false;
    if (filters.topic && question.topic !== filters.topic) return false;
    if (filters.role && question.roles.length > 0 && !question.roles.includes(filters.role)) return false;
    if (!search) return true;

    const searchableText = [
      question.question,
      question.category,
      question.topic,
      question.difficulty,
      question.evaluates,
      question.hint || '',
      question.answerFramework,
      ...question.tips,
      ...question.roles,
    ].join(' ').toLocaleLowerCase('en-US');
    return searchableText.includes(search);
  });
}

export function getInterviewQuestionTopics(questions) {
  return [...new Set(questions.map((question) => question.topic))]
    .sort((left, right) => left.localeCompare(right));
}

export function getInterviewQuestionRoles(questions, roles = careerRoles) {
  const questionRoles = new Set(questions.flatMap((question) => question.roles));
  return roles.filter((role) => questionRoles.has(role.title));
}

export function toggleInterviewQuestionBookmark(bookmarkedIds, questionId) {
  const bookmarks = new Set(bookmarkedIds);
  if (bookmarks.has(questionId)) bookmarks.delete(questionId);
  else bookmarks.add(questionId);
  return [...bookmarks];
}

export function readQuestionBookmarks(storage, validQuestionIds, uid) {
  const storageKey = getQuestionBookmarksStorageKey(uid);
  if (!storage || !storageKey) {
    return { ids: [], error: 'Bookmarks are unavailable because browser storage could not be accessed.' };
  }

  try {
    const stored = storage.getItem(storageKey);
    if (stored === null) return { ids: [], error: '' };
    const parsed = JSON.parse(stored);
    if (!Array.isArray(parsed)) {
      return { ids: [], error: 'Saved bookmarks could not be read. You can still browse questions.' };
    }
    const ids = [...new Set(parsed.filter((id) => typeof id === 'string' && validQuestionIds.has(id)))];
    return { ids, error: '' };
  } catch {
    return { ids: [], error: 'Saved bookmarks could not be read. You can still browse questions.' };
  }
}

export function writeQuestionBookmarks(storage, bookmarkedIds, uid) {
  const storageKey = getQuestionBookmarksStorageKey(uid);
  if (!storage || !storageKey) {
    return { saved: false, error: 'Bookmark could not be saved because browser storage is unavailable.' };
  }

  try {
    storage.setItem(storageKey, JSON.stringify(bookmarkedIds));
    return { saved: true, error: '' };
  } catch {
    return { saved: false, error: 'Bookmark could not be saved. Check your browser storage settings and try again.' };
  }
}
