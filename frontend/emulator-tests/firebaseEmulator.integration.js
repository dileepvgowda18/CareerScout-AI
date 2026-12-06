import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import test, { after, before, beforeEach } from 'node:test';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  deleteObject,
  getBytes,
  ref,
  uploadBytes,
} from 'firebase/storage';

const projectId = 'demo-careerscout-ai';
const emulatorHosts = {
  auth: process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099',
  firestore: process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080',
  storage: process.env.FIREBASE_STORAGE_EMULATOR_HOST || '127.0.0.1:9199',
};

function assertLoopbackHost(value, name) {
  const host = value.split(':')[0].replace(/^\[|\]$/g, '').toLowerCase();
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) {
    throw new Error(`${name} must point to a loopback emulator host, received "${host}".`);
  }
}

for (const [name, host] of Object.entries(emulatorHosts)) {
  assertLoopbackHost(host, name);
}

const emulatorHttp = (host) => `http://${host}`;
let testEnvironment;
let owner;
let otherUser;

async function authRequest(path, body) {
  const response = await fetch(
    `${emulatorHttp(emulatorHosts.auth)}/identitytoolkit.googleapis.com/v1/${path}?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
  );
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(`Firebase Auth emulator request failed (${response.status}): ${JSON.stringify(payload)}`);
  }
  return payload;
}

async function createAndSignInTestAccount(label) {
  const email = `emulator-${label}-${randomUUID()}@example.test`;
  const password = `Test-${randomUUID()}-9a`;
  const created = await authRequest('accounts:signUp', {
    email,
    password,
    returnSecureToken: true,
  });
  const signedIn = await authRequest('accounts:signInWithPassword', {
    email,
    password,
    returnSecureToken: true,
  });
  assert.equal(signedIn.localId, created.localId);
  assert.equal(signedIn.email, email);
  assert.ok(signedIn.idToken);
  return { uid: signedIn.localId, email, password, idToken: signedIn.idToken };
}

function tokenAuthTime(idToken) {
  const encodedPayload = idToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
  const payload = JSON.parse(Buffer.from(encodedPayload, 'base64').toString('utf8'));
  return payload.auth_time;
}

function firestoreFor(user, claims = {}) {
  return testEnvironment.authenticatedContext(user.uid, {
    email_verified: true,
    firebase: { sign_in_provider: 'password' },
    ...claims,
  }).firestore();
}

function storageFor(user, claims = {}) {
  return testEnvironment.authenticatedContext(user.uid, {
    email_verified: true,
    firebase: { sign_in_provider: 'password' },
    ...claims,
  }).storage(`gs://${projectId}.appspot.com`);
}

before(async () => {
  testEnvironment = await initializeTestEnvironment({
    projectId,
    firestore: {
      host: emulatorHosts.firestore.split(':')[0],
      port: Number(emulatorHosts.firestore.split(':').at(-1)),
      rules: await readFile(new URL('../../firestore.rules', import.meta.url), 'utf8'),
    },
    storage: {
      host: emulatorHosts.storage.split(':')[0],
      port: Number(emulatorHosts.storage.split(':').at(-1)),
      rules: await readFile(new URL('../../storage.rules', import.meta.url), 'utf8'),
    },
  });
  owner = await createAndSignInTestAccount('owner');
  otherUser = await createAndSignInTestAccount('other');
});

beforeEach(async () => {
  await testEnvironment.clearFirestore();
  await testEnvironment.clearStorage();
});

after(async () => {
  await testEnvironment?.cleanup();
});

test('Auth emulator creates a dedicated account and signs it in', async () => {
  const account = await createAndSignInTestAccount('auth');
  assert.match(account.email, /^emulator-auth-[0-9a-f-]+@example\.test$/);
  assert.ok(account.uid);
  assert.ok(account.idToken);
});

test('verified owner can persist and reload a profile document', async () => {
  const db = firestoreFor(owner);
  const profile = doc(db, 'users', owner.uid, 'profile', 'profile');
  await assertSucceeds(setDoc(profile, { username: 'emulator_student' }));
  const saved = await assertSucceeds(getDoc(profile));

  assert.equal(saved.data().username, 'emulator_student');
});

test('Firestore data is isolated by user and rejects unauthenticated or unverified access', async () => {
  const ownerProfile = doc(firestoreFor(owner), 'users', owner.uid, 'profile', 'profile');
  await assertSucceeds(setDoc(ownerProfile, { username: 'owner_only' }));

  const otherDb = firestoreFor(otherUser);
  await assertFails(getDoc(doc(otherDb, 'users', owner.uid, 'profile', 'profile')));
  await assertFails(setDoc(doc(otherDb, 'users', owner.uid, 'profile', 'profile'), { username: 'intruder' }));

  const unverified = testEnvironment.authenticatedContext(owner.uid, {
    email_verified: false,
    firebase: { sign_in_provider: 'password' },
  }).firestore();
  await assertFails(getDoc(doc(unverified, 'users', owner.uid, 'profile', 'profile')));
  await assertFails(getDoc(doc(testEnvironment.unauthenticatedContext().firestore(), 'users', owner.uid, 'profile', 'profile')));
});

test('Firestore rejects sessions authenticated before and during a password reset', async () => {
  const validAfterMs = 2_000_000;
  const finalValidAfterMs = 2_005_000;
  const revocationPath = doc(testEnvironment.unauthenticatedContext().firestore(),
    'auth_session_revocations',
    owner.uid,
  );
  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), 'auth_session_revocations', owner.uid),
      { valid_after_ms: validAfterMs, reset_pending: true },
    );
  });

  const profilePath = ['users', owner.uid, 'profile', 'profile'];
  const duringResetSession = firestoreFor(owner, { auth_time: 2_001 });
  await assertFails(getDoc(doc(duringResetSession, ...profilePath)));

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), 'auth_session_revocations', owner.uid),
      { valid_after_ms: finalValidAfterMs, reset_pending: false },
    );
  });

  const oldSession = firestoreFor(owner, { auth_time: 2_000 });
  const currentSession = firestoreFor(owner, { auth_time: 2_001 });
  await assertFails(getDoc(doc(oldSession, ...profilePath)));
  await assertFails(getDoc(doc(currentSession, ...profilePath)));
  const postResetSession = firestoreFor(owner, { auth_time: 2_006 });
  await assertSucceeds(getDoc(doc(postResetSession, ...profilePath)));
  await assertFails(getDoc(revocationPath));
  await assertFails(updateDoc(revocationPath, { valid_after_ms: validAfterMs + 1 }));
  await assertFails(deleteDoc(revocationPath));

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await deleteDoc(doc(context.firestore(), 'auth_session_revocations', owner.uid));
  });
  await assertFails(setDoc(
    doc(currentSession, 'auth_session_revocations', owner.uid),
    { valid_after_ms: validAfterMs, reset_pending: false },
  ));

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), 'auth_session_revocations', otherUser.uid),
      { reset_pending: false },
    );
  });
  const sessionWithMissingCutoff = firestoreFor(otherUser, { auth_time: 9_999 });
  await assertFails(getDoc(doc(sessionWithMissingCutoff, 'users', otherUser.uid, 'profile', 'profile')));

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), 'auth_session_revocations', otherUser.uid),
      { valid_after_ms: 'malformed', reset_pending: false },
    );
  });
  const sessionWithMalformedCutoff = firestoreFor(otherUser, { auth_time: 9_999 });
  await assertFails(getDoc(doc(sessionWithMalformedCutoff, 'users', otherUser.uid, 'profile', 'profile')));

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), 'auth_session_revocations', otherUser.uid),
      { valid_after: 2_000 },
    );
  });
  const legacySession = firestoreFor(otherUser, { auth_time: 2_001 });
  await assertSucceeds(getDoc(doc(legacySession, 'users', otherUser.uid, 'profile', 'profile')));
});

test('a concurrent sign-in with the old password stays blocked during reset and after finalization', async () => {
  const account = await createAndSignInTestAccount('reset-race');
  const newPassword = `Reset-${randomUUID()}-9b`;
  const pendingCutoff = Math.floor(Date.now() / 1000) * 1000;
  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), 'users', account.uid, 'profile', 'profile'),
      { username: 'reset_race_test' },
    );
    await setDoc(
      doc(context.firestore(), 'auth_session_revocations', account.uid),
      { valid_after_ms: pendingCutoff, reset_pending: true },
    );
  });

  const concurrentOldPasswordSignIn = await authRequest('accounts:signInWithPassword', {
    email: account.email,
    password: account.password,
    returnSecureToken: true,
  });
  const oldAuthTime = tokenAuthTime(concurrentOldPasswordSignIn.idToken);
  const duringResetSession = firestoreFor(account, { auth_time: oldAuthTime });
  await assertFails(getDoc(doc(duringResetSession, 'users', account.uid, 'profile', 'profile')));

  await authRequest('accounts:update', {
    idToken: concurrentOldPasswordSignIn.idToken,
    password: newPassword,
    returnSecureToken: true,
  });
  const oldPasswordResponse = await fetch(
    `${emulatorHttp(emulatorHosts.auth)}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: account.email,
        password: account.password,
        returnSecureToken: true,
      }),
    },
  );
  assert.equal(oldPasswordResponse.ok, false);

  await testEnvironment.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), 'auth_session_revocations', account.uid),
      { valid_after_ms: oldAuthTime * 1000, reset_pending: false },
    );
  });
  await assertFails(getDoc(doc(firestoreFor(account, { auth_time: oldAuthTime }),
    'users', account.uid, 'profile', 'profile')));

  let newPasswordSignIn;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1100));
    newPasswordSignIn = await authRequest('accounts:signInWithPassword', {
      email: account.email,
      password: newPassword,
      returnSecureToken: true,
    });
    if (tokenAuthTime(newPasswordSignIn.idToken) > oldAuthTime) break;
  }
  const newAuthTime = tokenAuthTime(newPasswordSignIn.idToken);
  assert.ok(newAuthTime > oldAuthTime);
  await assertSucceeds(getDoc(doc(
    firestoreFor(account, { auth_time: newAuthTime }),
    'users',
    account.uid,
    'profile',
    'profile',
  )));
});

test('application tracker documents persist while enforcing the existing schema', async () => {
  const db = firestoreFor(owner);
  const application = doc(db, 'users', owner.uid, 'jobApplications', 'synthetic-application');
  const validApplication = {
    companyName: 'Synthetic Careers Ltd',
    jobTitle: 'Test Engineer',
    jobUrl: 'https://example.test/jobs/test-engineer',
    location: 'Remote',
    employmentType: 'Full-time',
    status: 'Saved',
    dateApplied: '',
    followUpDate: '',
    description: 'Synthetic E2E fixture.',
    notes: '',
    dateSaved: Timestamp.now(),
  };
  await assertSucceeds(setDoc(application, validApplication));
  const saved = await assertSucceeds(getDoc(application));
  assert.equal(saved.data().jobTitle, validApplication.jobTitle);
  assert.equal(saved.data().status, 'Saved');

  await assertFails(setDoc(
    doc(db, 'users', owner.uid, 'jobApplications', 'invalid-application'),
    { ...validApplication, unexpected: true },
  ));
});

test('skill progress persists and another user cannot read it', async () => {
  const progress = doc(firestoreFor(owner), 'users', owner.uid, 'skillProgress', 'synthetic-python');
  await assertSucceeds(setDoc(progress, {
    careerPath: 'Synthetic QA Engineer',
    skill: 'Python',
    completed: true,
  }));
  const saved = await assertSucceeds(getDoc(progress));
  assert.equal(saved.data().completed, true);

  const otherProgress = doc(firestoreFor(otherUser), 'users', owner.uid, 'skillProgress', 'synthetic-python');
  await assertFails(getDoc(otherProgress));
});

test('career roadmap progress is owner-only and validates bounded server-timestamped data', async () => {
  const progress = doc(
    firestoreFor(owner),
    'users',
    owner.uid,
    'careerRoadmapProgress',
    'software-engineer-backend',
  );
  await assertSucceeds(setDoc(progress, {
    completedTaskIds: ['beginner:study:1:python'],
    updatedAt: serverTimestamp(),
  }));
  const saved = await assertSucceeds(getDoc(progress));
  assert.deepEqual(saved.data().completedTaskIds, ['beginner:study:1:python']);
  assert.ok(saved.data().updatedAt instanceof Timestamp);

  await assertFails(getDoc(doc(
    firestoreFor(otherUser),
    'users',
    owner.uid,
    'careerRoadmapProgress',
    'software-engineer-backend',
  )));
  await assertFails(setDoc(
    doc(firestoreFor(owner), 'users', owner.uid, 'careerRoadmapProgress', 'unexpected-field'),
    { completedTaskIds: [], updatedAt: serverTimestamp(), unexpected: true },
  ));
  await assertFails(setDoc(
    doc(firestoreFor(owner), 'users', owner.uid, 'careerRoadmapProgress', 'too-many-tasks'),
    { completedTaskIds: Array(101).fill('task-id'), updatedAt: serverTimestamp() },
  ));
  await assertFails(setDoc(
    doc(firestoreFor(owner), 'users', owner.uid, 'careerRoadmapProgress', 'client-timestamp'),
    { completedTaskIds: [], updatedAt: Timestamp.fromMillis(1) },
  ));
});

test('Storage permits owner avatar operations and denies other users and invalid files', async () => {
  const ownerStorage = storageFor(owner);
  const avatar = ref(ownerStorage, `users/${owner.uid}/profile/avatar-emulator-test.jpg`);
  await assertSucceeds(uploadBytes(avatar, new Uint8Array([0xff, 0xd8, 0xff]), {
    contentType: 'image/jpeg',
  }));
  const bytes = await assertSucceeds(getBytes(avatar));
  assert.deepEqual([...new Uint8Array(bytes)], [0xff, 0xd8, 0xff]);
  await assertSucceeds(deleteObject(avatar));

  const otherAvatar = ref(storageFor(otherUser), `users/${owner.uid}/profile/avatar-emulator-test.jpg`);
  await assertFails(uploadBytes(otherAvatar, new Uint8Array([0xff]), { contentType: 'image/jpeg' }));
  await assertFails(getBytes(otherAvatar));

  const invalidType = ref(ownerStorage, `users/${owner.uid}/profile/avatar-invalid.jpg`);
  await assertFails(uploadBytes(invalidType, new Uint8Array([1]), { contentType: 'text/plain' }));
  const invalidName = ref(ownerStorage, `users/${owner.uid}/profile/not-an-avatar.txt`);
  await assertFails(uploadBytes(invalidName, new Uint8Array([1]), { contentType: 'image/jpeg' }));

  const unauthenticatedStorage = testEnvironment.unauthenticatedContext()
    .storage(`gs://${projectId}.appspot.com`);
  await assertFails(getBytes(ref(unauthenticatedStorage, `users/${owner.uid}/profile/avatar-emulator-test.jpg`)));
});

test('application query remains scoped to the signed-in user', async () => {
  const ownCollection = collection(firestoreFor(owner), 'users', owner.uid, 'jobApplications');
  const otherCollection = collection(firestoreFor(otherUser), 'users', owner.uid, 'jobApplications');
  await assertSucceeds(getDocs(ownCollection));
  await assertFails(getDocs(otherCollection));
  await assertSucceeds(deleteDoc(doc(firestoreFor(owner), 'users', owner.uid, 'skillProgress', 'missing')));
});
