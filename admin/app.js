'use strict';

// The client's admin page: ads and "How-to" videos. See docs/admin-page.md.
//
// Hiding things here is only for convenience. What an account may change is decided by
// storage.rules and firestore.rules, which check the `admin` claim.

/* global firebase */

// On a developer's machine the page only ever talks to the emulators, never to live data.
const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
const projectId = isLocal ? 'demo-hobbyhut' : 'hobby-hut-dev';

// Public web config, the same as in src/environments/.
firebase.initializeApp({
  apiKey: 'AIzaSyA1IVLpKJ4bXYq_Khv18gddW752nV3TuLo',
  authDomain: 'hobby-hut-dev.firebaseapp.com',
  projectId,
  storageBucket: `${projectId}.appspot.com`,
  appId: '1:260500691691:web:b97bd67acc573bc4087cae',
});

const auth = firebase.auth();
const db = firebase.firestore();
const storage = firebase.storage();
if (isLocal) {
  auth.useEmulator('http://127.0.0.1:9099');
  db.useEmulator('127.0.0.1', 8080);
  storage.useEmulator('127.0.0.1', 9199);
}

const ADS_FOLDER = 'ads_new';
const VIDEOS_FOLDER = 'setting_videos';
const THUMBNAILS_FOLDER = 'setting_videos/thumbnails';
const videosDoc = db.doc('appContent/settingsVideos');

const MB = 1024 * 1024;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

const defaultVideo = (id, title, file, token, thumbnail) => ({
  id,
  title,
  src:
    'https://firebasestorage.googleapis.com/v0/b/hobby-hut-dev.appspot.com/o/' +
    `setting_videos%2F${file}?alt=media&token=${token}`,
  thumbnail: `assets/setting_video/${thumbnail}`,
});

/**
 * What the app shows until the list is saved for the first time. Keep in step with
 * src/app/core/guide-videos.ts. They have no `srcPath`: app versions from before this page
 * play these exact files, so the page never deletes them from Storage.
 */
const DEFAULT_VIDEOS = [
  defaultVideo('gary', 'Gary', 'Gary.mp4', 'd4380dae-fd45-411a-8002-6c982854b733', 'garry_thumbnail.jpeg'),
  defaultVideo('barry', 'Barry', 'Barry.mp4', 'd372a753-ee0d-43d5-b6f9-5e5c5bb66059', 'baary_thumnail.jpeg'),
  defaultVideo('jane', 'Jane', 'Jane_01.mp4', '97c06bbb-9250-4292-a25d-4185b6b58862', 'jane_thumbnail.jpeg'),
  defaultVideo('jenny', 'Jenny', 'Jenny.mp4', '567b10f1-4d15-46b5-b8e0-566439129f3b', 'jenny_thumbnail.jpeg'),
];

const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- helpers

/** An error whose message is written for the person using the page. */
class UserError extends Error {}

function explain(error) {
  if (error instanceof UserError) {
    return error.message;
  }
  console.error(error);
  switch (error && error.code) {
    case 'storage/unauthorized':
    case 'permission-denied':
      return 'This account is not allowed to do that. Sign out, sign in again and retry.';
    case 'storage/object-not-found':
      return 'That file no longer exists. Reload the page.';
    case 'storage/retry-limit-exceeded':
    case 'unavailable':
    case 'auth/network-request-failed':
      return 'Could not reach the server. Check your connection and try again.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in window. Allow pop-ups for this page and try again.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function button(text, label, onClick, className = '') {
  const node = element('button', `btn quiet ${className}`, text);
  node.type = 'button';
  node.setAttribute('aria-label', label);
  node.addEventListener('click', onClick);
  return node;
}

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').textContent = ''), 5000);
}

function checkFile(file, types, maxMb, wrongType) {
  if (!types.includes(file.type)) {
    throw new UserError(wrongType);
  }
  if (file.size >= maxMb * MB) {
    throw new UserError(`"${file.name}" is too big. It has to be under ${maxMb} MB.`);
  }
}

const checkImage = (file) =>
  checkFile(file, IMAGE_TYPES, 5, 'The image has to be a JPG, PNG, WebP or GIF file.');
const checkVideo = (file) => checkFile(file, ['video/mp4'], 200, 'The video has to be an MP4 file.');

/** Empty, or a full web address. "example.com" is accepted and completed. */
function cleanLink(input) {
  const text = input.trim();
  if (!text) {
    return '';
  }
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(text) ? text : `https://${text}`);
    if (['https:', 'http:'].includes(url.protocol) && url.hostname.includes('.')) {
      return url.href;
    }
  } catch (error) {
    // Reported below.
  }
  throw new UserError('The link has to be a web address, like https://example.com.');
}

/** A name nothing else has, so an upload can never replace another file. */
function uniqueName(file) {
  const safe = file.name.replace(/[^\w.-]+/g, '_').slice(-60);
  return `${Date.now()}_${crypto.randomUUID().slice(0, 8)}_${safe}`;
}

/** Uploads one file. `onProgress` receives the number of bytes sent so far. */
async function upload(folder, file, onProgress, customMetadata) {
  const ref = storage.ref(`${folder}/${uniqueName(file)}`);
  const task = ref.put(file, { contentType: file.type, customMetadata });
  task.on('state_changed', (state) => onProgress(state.bytesTransferred), () => {});
  await task;
  return { path: ref.fullPath, url: await ref.getDownloadURL() };
}

/** Removes files nothing points to any more. A leftover file is harmless, so never fails. */
async function discard(paths) {
  await Promise.all(
    paths
      .filter(Boolean)
      .map((path) => storage.ref(path).delete().catch((error) => console.warn(path, error))),
  );
}

// ---------------------------------------------------------------- dialogs

let busy = false;

window.addEventListener('beforeunload', (event) => {
  if (busy) {
    event.preventDefault();
    event.returnValue = '';
  }
});

/** Opens a dialog. `onSubmit(setProgress)` does the work; the dialog closes when it succeeds. */
function openDialog(name, onSubmit) {
  const dialog = $(`${name}-dialog`);
  const form = $(`${name}-form`);
  const error = form.querySelector('.error');
  const progress = form.querySelector('progress');
  const submit = form.querySelector('[type=submit]');
  const cancel = form.querySelector('[data-close]');
  const label = submit.textContent;
  error.textContent = '';

  cancel.onclick = () => dialog.close();
  // Escape must not hide an upload that is still running.
  dialog.oncancel = (event) => busy && event.preventDefault();
  form.onsubmit = async (event) => {
    event.preventDefault();
    if (busy) {
      return;
    }
    busy = true;
    error.textContent = '';
    submit.disabled = cancel.disabled = true;
    submit.textContent = 'Working…';
    try {
      await onSubmit((percent) => {
        progress.hidden = false;
        progress.value = percent;
      });
      dialog.close();
    } catch (failure) {
      error.textContent = explain(failure);
    } finally {
      busy = false;
      submit.disabled = cancel.disabled = false;
      submit.textContent = label;
      if (progress) {
        progress.hidden = true;
        progress.value = 0;
      }
    }
  };
  dialog.showModal();
}

function confirmDelete(title, text, onConfirm) {
  $('delete-title').textContent = title;
  $('delete-text').textContent = text;
  openDialog('delete', onConfirm);
}

function showMessage(container, text, retry) {
  const notice = element('p', 'notice', `${text} `);
  if (retry) {
    notice.append(button('Try again', 'Try again', retry));
  }
  container.replaceChildren(notice);
}

// ---------------------------------------------------------------- ads

async function loadAds() {
  try {
    const { items } = await storage.ref(ADS_FOLDER).listAll();
    const ads = await Promise.all(
      items.map(async (ref) => {
        const [url, metadata] = await Promise.all([ref.getDownloadURL(), ref.getMetadata()]);
        const link = (metadata.customMetadata && metadata.customMetadata.link) || '';
        return { ref, url, link, custom: metadata.customMetadata, added: metadata.timeCreated };
      }),
    );
    ads.sort((a, b) => b.added.localeCompare(a.added));
    if (ads.length) {
      $('ads').replaceChildren(...ads.map(adCard));
    } else {
      showMessage($('ads'), 'No ads yet. The app shows a placeholder picture instead.');
    }
  } catch (error) {
    showMessage($('ads'), explain(error), loadAds);
  }
}

function adCard(ad) {
  const card = element('article', 'card item');
  const picture = element('img', 'picture');
  picture.src = ad.url;
  picture.alt = `Ad: ${ad.link || ad.ref.name}`;

  const body = element('div', 'body');
  if (/^https?:\/\//i.test(ad.link)) {
    const link = element('a', '', ad.link);
    link.href = ad.link;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    body.append(link);
  } else {
    body.append(element('small', '', ad.link || 'No link'));
  }

  const actions = element('div', 'actions');
  actions.append(
    button('Edit link', `Edit link of ${picture.alt}`, () => editAd(ad)),
    button(
      'Delete',
      `Delete ${picture.alt}`,
      () =>
        confirmDelete(
          'Delete this ad?',
          'It disappears from the app and cannot be brought back.',
          async () => {
            await ad.ref.delete();
            await loadAds();
            toast('Ad deleted');
          },
        ),
      'delete',
    ),
  );
  card.append(picture, body, actions);
  return card;
}

function addAd() {
  $('ad-form').reset();
  $('ad-dialog-title').textContent = 'Add ad';
  $('ad-file-row').hidden = false;
  openDialog('ad', async (setProgress) => {
    const file = $('ad-file').files[0];
    if (!file) {
      throw new UserError('Choose an image first.');
    }
    checkImage(file);
    const link = cleanLink($('ad-link').value);
    await upload(ADS_FOLDER, file, (sent) => setProgress((sent / file.size) * 100), { link });
    await loadAds();
    toast('Ad added');
  });
}

function editAd(ad) {
  $('ad-form').reset();
  $('ad-dialog-title').textContent = 'Edit link';
  $('ad-file-row').hidden = true;
  $('ad-link').value = ad.link;
  openDialog('ad', async () => {
    const link = cleanLink($('ad-link').value);
    await ad.ref.updateMetadata({ customMetadata: { ...ad.custom, link } });
    await loadAds();
    toast('Link saved');
  });
}

// ---------------------------------------------------------------- videos

const videosIn = (snapshot) =>
  snapshot.exists && Array.isArray(snapshot.data().videos) ? snapshot.data().videos : DEFAULT_VIDEOS;

/** Applies `change` to the newest saved list, so two open pages cannot undo each other. */
async function changeVideos(change) {
  await db.runTransaction(async (tx) => {
    const videos = change([...videosIn(await tx.get(videosDoc))]);
    tx.set(videosDoc, {
      videos,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
    });
  });
  await loadVideos();
}

async function loadVideos() {
  try {
    const videos = videosIn(await videosDoc.get({ source: 'server' }));
    if (videos.length) {
      $('videos').replaceChildren(...videos.map(videoCard));
    } else {
      showMessage($('videos'), 'No videos. The app hides this section until you add one.');
    }
  } catch (error) {
    showMessage($('videos'), explain(error), loadVideos);
  }
}

function videoCard(video, index, all) {
  const card = element('article', 'card item');
  const player = element('video', 'picture');
  player.src = video.src;
  player.poster = video.thumbnail;
  player.controls = true;
  player.preload = 'none';
  player.setAttribute('aria-label', video.title);

  const body = element('div', 'body');
  body.append(element('div', 'name', video.title));

  const earlier = button('←', `Move ${video.title} earlier`, () => moveVideo(video, -1));
  const later = button('→', `Move ${video.title} later`, () => moveVideo(video, 1));
  earlier.disabled = index === 0;
  later.disabled = index === all.length - 1;

  const actions = element('div', 'actions');
  actions.append(
    earlier,
    later,
    button('Edit', `Edit ${video.title}`, () => editVideo(video)),
    button('Delete', `Delete ${video.title}`, () => deleteVideo(video), 'delete'),
  );
  card.append(player, body, actions);
  return card;
}

async function moveVideo(video, step) {
  if (busy) {
    return;
  }
  busy = true;
  $('videos').querySelectorAll('button').forEach((node) => (node.disabled = true));
  try {
    await changeVideos((videos) => {
      const from = videos.findIndex((entry) => entry.id === video.id);
      const to = from + step;
      if (from >= 0 && to >= 0 && to < videos.length) {
        videos.splice(to, 0, ...videos.splice(from, 1));
      }
      return videos;
    });
    toast('Order saved');
  } catch (error) {
    toast(explain(error));
    await loadVideos();
  } finally {
    busy = false;
  }
}

function deleteVideo(video) {
  confirmDelete(
    `Delete "${video.title}"?`,
    'It disappears from the app. To bring it back you would have to add it again.',
    async () => {
      await changeVideos((videos) => videos.filter((entry) => entry.id !== video.id));
      await discard([video.srcPath, video.thumbnailPath]);
      toast('Video deleted');
    },
  );
}

/** Adds a video, or changes `video` when one is given. */
function editVideo(video) {
  $('video-form').reset();
  $('video-dialog-title').textContent = video ? 'Edit video' : 'Add video';
  $('video-file-label').textContent = video ? 'Replace video (optional)' : 'Video';
  $('video-thumb-label').textContent = video ? 'Replace cover image (optional)' : 'Cover image';
  $('video-title').value = video ? video.title : '';

  openDialog('video', async (setProgress) => {
    const title = $('video-title').value.trim();
    const file = $('video-file').files[0];
    const thumb = $('video-thumb').files[0];
    if (!title) {
      throw new UserError('Give the video a title.');
    }
    if (!video && !(file && thumb)) {
      throw new UserError('Choose a video and a cover image.');
    }
    if (file) {
      checkVideo(file);
    }
    if (thumb) {
      checkImage(thumb);
    }

    const total = (file ? file.size : 0) + (thumb ? thumb.size : 0);
    const uploaded = [];
    const changes = { title };
    try {
      let done = 0;
      const report = (sent) => setProgress(((done + sent) / total) * 100);
      if (thumb) {
        const { path, url } = await upload(THUMBNAILS_FOLDER, thumb, report);
        uploaded.push(path);
        Object.assign(changes, { thumbnail: url, thumbnailPath: path });
        done += thumb.size;
      }
      if (file) {
        const { path, url } = await upload(VIDEOS_FOLDER, file, report);
        uploaded.push(path);
        Object.assign(changes, { src: url, srcPath: path });
      }
      await saveVideo(video, changes);
    } catch (error) {
      await discard(uploaded);
      throw error;
    }
    if (video) {
      await discard([file && video.srcPath, thumb && video.thumbnailPath]);
    }
    toast(video ? 'Video saved' : 'Video added');
  });
}

function saveVideo(video, changes) {
  return changeVideos((videos) => {
    if (!video) {
      if (videos.length >= 50) {
        throw new UserError('There is room for 50 videos. Delete one first.');
      }
      return [...videos, { id: crypto.randomUUID(), ...changes }];
    }
    if (!videos.some((entry) => entry.id === video.id)) {
      throw new UserError('This video was deleted in the meantime. Reload the page.');
    }
    return videos.map((entry) => (entry.id === video.id ? { ...entry, ...changes } : entry));
  });
}

// ---------------------------------------------------------------- sign-in

function show(view) {
  for (const name of ['loading', 'sign-in', 'no-access', 'admin']) {
    $(`view-${name}`).hidden = name !== view;
  }
}

async function enter(user) {
  $('who').textContent = user ? user.email || '' : '';
  $('sign-out').hidden = !user;
  if (!user) {
    // Nothing of the previous account stays on the page.
    $('ads').replaceChildren();
    $('videos').replaceChildren();
    document.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
    show('sign-in');
    return;
  }
  show('loading');
  try {
    // `true`: access may have been given or taken away since the last visit.
    const { claims } = await user.getIdTokenResult(true);
    if (claims.admin !== true) {
      $('no-access-email').textContent = user.email || 'an account without email';
      show('no-access');
      return;
    }
    showMessage($('ads'), 'Loading…');
    showMessage($('videos'), 'Loading…');
    show('admin');
    await Promise.all([loadAds(), loadVideos()]);
  } catch (error) {
    if (auth.currentUser) {
      $('sign-in-error').textContent = explain(error);
      show('sign-in');
    }
  }
}

$('sign-in').addEventListener('click', async () => {
  $('sign-in-error').textContent = '';
  if (auth.currentUser) {
    // Signed in already, but checking the access failed (no connection, for example).
    enter(auth.currentUser);
    return;
  }
  try {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    // onAuthStateChanged below takes it from here.
    await auth.signInWithPopup(provider);
  } catch (error) {
    if (!['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(error.code)) {
      $('sign-in-error').textContent = explain(error);
    }
  }
});
$('sign-out').addEventListener('click', () => {
  if (busy) {
    toast('Wait until the current change is saved.');
    return;
  }
  auth.signOut();
});
$('recheck').addEventListener('click', () => enter(auth.currentUser));
$('add-ad').addEventListener('click', addAd);
$('add-video').addEventListener('click', () => editVideo(null));

let knownUser;
auth.onAuthStateChanged((user) => {
  const uid = user ? user.uid : null;
  if (uid !== knownUser) {
    knownUser = uid;
    enter(user);
  }
});
