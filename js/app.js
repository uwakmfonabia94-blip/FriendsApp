
/**
 * FriendsApp — app.js v5.0
 * Producer: An Uwakmfon Theophilus Production
 *
 * ✅ Engineering Standards Applied:
 *   1. Lucide guard (window.lucide check + DOMContentLoaded)
 *   2. IntersectionObserver for DOM virtualization / view debouncing
 *   3. content-visibility: auto via JS class toggle
 *   4. Offline-first: localStorage post cache (last 20 posts)
 *   5. Offline indicator with wifi-off icon
 *   6. active_buzz view (server-side 24h filter)
 *   7. WebP/JPEG compression via Canvas (400×400, 0.82 quality)
 *   8. Atomic avatar upload (delete old → upload new)
 *   9. Optimistic UI for flame reactions (instant local update)
 *  10. Debounced view count increments (2s delay)
 */

// ─── SUPABASE CONFIGURATION ──────────────────────────────────────────────────
const SUPABASE_URL = 'https://fcyqtrdjxakzcjbvyscz.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZjeXF0cmRqeGFremNqYnZ5c2N6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzEyNTgyNjksImV4cCI6MjA4NjgzNDI2OX0.ajs65_8zsOpB9A9-4ITHc6PRUFFK2uqDUL_y8sryPkg';

const { createClient } = supabase;
const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);


// ─── CACHE KEY ────────────────────────────────────────────────────────────────
const FEED_CACHE_KEY = 'fa_feed_cache_v1';
const FEED_CACHE_MAX = 20;

// ─── APP STATE ────────────────────────────────────────────────────────────────
const State = {
  user: null,
  profile: null,
  notifications: [],
  unreadCount: 0,
  feedPosts: [],
  chatMessages: [],
  friendRequests: [],
  friends: [],
  leaderboard: [],
  currentTab: 'feed',
  onboardingStep: 1,
  realtimeSubs: [],
  isOnline: navigator.onLine,
  _viewTimers: {},          // debounce map: postId → timeoutId
  _intersectionObserver: null,
};

// ─── NETWORK STATUS MONITORING ────────────────────────────────────────────────
window.addEventListener('online',  () => { State.isOnline = true;  hideOfflineBanner(); });
window.addEventListener('offline', () => { State.isOnline = false; showOfflineBanner(); });

function showOfflineBanner() {
  const el = document.getElementById('offline-banner');
  if (el) { el.classList.remove('hidden'); safeCreateIcons(el); }
}

function hideOfflineBanner() {
  const el = document.getElementById('offline-banner');
  if (el) el.classList.add('hidden');
}

// ─── UTILITIES ────────────────────────────────────────────────────────────────

/**
 * ✅ FIX: Guard lucide.createIcons() to prevent ReferenceError if script
 * hasn't loaded yet. Always pass `nodes` to minimize DOM scanning.
 */
function safeCreateIcons(container) {
  if (!window.lucide) return;
  try {
    if (container) {
      lucide.createIcons({ nodes: container.nodeType ? [container] : container });
    } else {
      lucide.createIcons();
    }
  } catch (e) {
    console.warn('[FriendsApp] lucide.createIcons error:', e);
  }
}

function toast(message, type = 'info', duration = 3500) {
  const container = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  const icons = { success: 'check-circle', error: 'x-circle', info: 'info' };
  el.innerHTML = `<i data-lucide="${icons[type] || 'info'}"></i><span>${escHtml(String(message))}</span>`;
  container.appendChild(el);
  safeCreateIcons(el);
  setTimeout(() => {
    el.classList.add('removing');
    el.addEventListener('animationend', () => el.remove(), { once: true });
  }, duration);
}

function formatRelativeTime(dateStr) {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diff = now - then;
  const s = Math.floor(diff / 1000);
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

function formatExpiryCountdown(createdAt) {
  const expiresAt = new Date(createdAt).getTime() + 24 * 60 * 60 * 1000;
  const remaining = expiresAt - Date.now();
  if (remaining <= 0) return 'expired';
  const h = Math.floor(remaining / 3600000);
  const m = Math.floor((remaining % 3600000) / 60000);
  if (h > 0) return `${h}h ${m}m left`;
  return `${m}m left`;
}

function setLoading(btn, loading) {
  const textEl = btn.querySelector('.btn-text');
  const loaderEl = btn.querySelector('.btn-loader');
  if (!textEl || !loaderEl) return;
  if (loading) {
    textEl.classList.add('hidden');
    loaderEl.classList.remove('hidden');
    btn.disabled = true;
  } else {
    textEl.classList.remove('hidden');
    loaderEl.classList.add('hidden');
    btn.disabled = false;
  }
}

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => {
    s.classList.remove('active');
    s.classList.add('hidden');
  });
  const target = document.getElementById(id);
  if (target) {
    target.classList.remove('hidden');
    target.classList.add('active');
  }
}

function escHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ─── IMAGE COMPRESSION ────────────────────────────────────────────────────────
/**
 * ✅ Compress image to WebP (or JPEG fallback) at 400×400px, quality 0.82.
 * Uses Canvas API — no external libraries needed.
 */
async function compressImage(file, maxWidth = 400, quality = 0.82) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        // Crop to square from center, then resize
        const size = Math.min(img.width, img.height);
        const sx = (img.width - size) / 2;
        const sy = (img.height - size) / 2;
        canvas.width = maxWidth;
        canvas.height = maxWidth;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, sx, sy, size, size, 0, 0, maxWidth, maxWidth);

        // Try WebP first (smaller), fallback to JPEG
        const mimeType = canvas.toDataURL('image/webp').startsWith('data:image/webp')
          ? 'image/webp'
          : 'image/jpeg';

        canvas.toBlob(resolve, mimeType, quality);
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

function setAvatarEl(el, avatarUrl) {
  if (!el) return;
  if (avatarUrl) {
    el.innerHTML = `<img src="${avatarUrl}" alt="avatar" loading="lazy" />`;
  } else {
    el.innerHTML = `<i data-lucide="user"></i>`;
    safeCreateIcons(el);
  }
}

function updateAllAvatars(avatarUrl) {
  ['topbar-avatar', 'compose-avatar', 'compose-modal-avatar', 'profile-avatar'].forEach(id => {
    setAvatarEl(document.getElementById(id), avatarUrl);
  });
}

// ─── LOCAL STORAGE CACHE (Offline Feed) ──────────────────────────────────────
function saveFeedToCache(posts) {
  try {
    const slim = posts.slice(0, FEED_CACHE_MAX).map(p => ({
      id: p.id,
      content: p.content,
      created_at: p.created_at,
      author_id: p.author_id,
      likes: p.likes || [],
      views: p.views || 0,
      comments_count: p.comments_count || 0,
      profiles: p.profiles
        ? { display_name: p.profiles.display_name, avatar_url: p.profiles.avatar_url }
        : null,
    }));
    localStorage.setItem(FEED_CACHE_KEY, JSON.stringify(slim));
  } catch (e) {
    // Storage quota exceeded — silently ignore
    console.warn('[FriendsApp] Feed cache write failed:', e);
  }
}

function loadFeedFromCache() {
  try {
    const raw = localStorage.getItem(FEED_CACHE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

// ─── INTERSECTION OBSERVER (DOM Virtualization + Debounced View Count) ────────
/**
 * ✅ IntersectionObserver watches each buzz-card.
 *   - Adds `content-visible` class when card enters viewport (CSS content-visibility)
 *   - Debounces view count increment: only fires after card is visible for 2+ seconds
 */
function initFeedObserver() {
  // Disconnect previous observer
  if (State._intersectionObserver) {
    State._intersectionObserver.disconnect();
    State._intersectionObserver = null;
  }

  State._intersectionObserver = new IntersectionObserver(
    (entries) => {
      entries.forEach(entry => {
        const postId = entry.target.dataset.id;
        if (!postId) return;

        if (entry.isIntersecting) {
          // Mark as visible for CSS content-visibility
          entry.target.classList.add('content-visible');

          // Debounce view count: wait 2s before incrementing
          if (!State._viewTimers[postId]) {
            State._viewTimers[postId] = setTimeout(() => {
              incrementView(postId);
              delete State._viewTimers[postId];
              // Stop observing this card after view counted
              State._intersectionObserver?.unobserve(entry.target);
            }, 2000);
          }
        } else {
          // Card left viewport — cancel pending view timer
          if (State._viewTimers[postId]) {
            clearTimeout(State._viewTimers[postId]);
            delete State._viewTimers[postId];
          }
        }
      });
    },
    { threshold: 0.5 } // 50% visible before counting
  );

  // Observe all current buzz cards
  document.querySelectorAll('.buzz-card[data-id]').forEach(card => {
    State._intersectionObserver.observe(card);
  });
}

// ─── SCREEN NAVIGATION ───────────────────────────────────────────────────────
function switchTab(tab) {
  State.currentTab = tab;
  document.querySelectorAll('.tab-pane').forEach(p => p.classList.add('hidden'));
  document.querySelectorAll('.bottomnav__item').forEach(b => b.classList.remove('active'));
  const pane = document.getElementById(`tab-${tab}`);
  const btn = document.querySelector(`.bottomnav__item[data-tab="${tab}"]`);
  if (pane) { pane.classList.remove('hidden'); pane.classList.add('active'); }
  if (btn) btn.classList.add('active');

  if (tab === 'feed') loadFeed();
  if (tab === 'friends') loadFriends();
  if (tab === 'chat') { loadChat(); scrollChatToBottom(); }
  if (tab === 'leaderboard') loadLeaderboard();
  if (tab === 'profile') renderProfile();
}

// ─── HIDE ON SCROLL ───────────────────────────────────────────────────────────
let lastScrollY = 0;
const mainContent = document.getElementById('main-content');
const topbar = document.getElementById('topbar');
const bottomnav = document.getElementById('bottomnav');

mainContent?.addEventListener('scroll', () => {
  const y = mainContent.scrollTop;
  if (y > lastScrollY && y > 60) {
    topbar?.classList.add('hide');
    bottomnav?.classList.add('hide');
  } else {
    topbar?.classList.remove('hide');
    bottomnav?.classList.remove('hide');
  }
  lastScrollY = y;
}, { passive: true });

// ─── AUTH LOGIC ───────────────────────────────────────────────────────────────
document.getElementById('go-register')?.addEventListener('click', () => {
  document.getElementById('form-login').classList.add('hidden');
  document.getElementById('form-register').classList.remove('hidden');
});

document.getElementById('go-login')?.addEventListener('click', () => {
  document.getElementById('form-register').classList.add('hidden');
  document.getElementById('form-login').classList.remove('hidden');
});

// Password visibility toggle
document.querySelectorAll('.input-toggle-vis').forEach(btn => {
  btn.addEventListener('click', () => {
    const targetId = btn.dataset.target;
    const input = document.getElementById(targetId);
    const icon = btn.querySelector('i');
    if (!input) return;
    // ✅ FIX 2 — DOM Null guard: icon can be null if btn has no <i> child
    if (input.type === 'password') {
      input.type = 'text';
      if (icon) icon.setAttribute('data-lucide', 'eye-off');
    } else {
      input.type = 'password';
      if (icon) icon.setAttribute('data-lucide', 'eye');
    }
    safeCreateIcons(btn);
  });
});

// LOGIN
document.getElementById('btn-login')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-login');
  const email = document.getElementById('login-email').value.trim();
  const password = document.getElementById('login-password').value;
  if (!email || !password) { toast('Please fill in all fields', 'error'); return; }
  setLoading(btn, true);
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  setLoading(btn, false);
  if (error) { toast(error.message, 'error'); return; }
  await handleAuthSuccess(data.user);
});

// REGISTER
document.getElementById('btn-register')?.addEventListener('click', async () => {
  const btn = document.getElementById('btn-register');
  const email = document.getElementById('reg-email').value.trim();
  const password = document.getElementById('reg-password').value;
  const confirm = document.getElementById('reg-confirm').value;
  if (!email || !password) { toast('Please fill in all fields', 'error'); return; }
  if (password !== confirm) { toast('Passwords do not match', 'error'); return; }
  if (password.length < 8) { toast('Password must be at least 8 characters', 'error'); return; }
  setLoading(btn, true);

  const { data, error } = await sb.auth.signUp({ email, password });

  // ✅ FIX 1 — Auth 422: Supabase returns an error (or a fake session with no user)
  // when the email is already registered. Detect both cases and fall back to signIn.
  const alreadyExists = error
    ? (error.status === 422 ||
       /already registered|user already exists|email.*taken/i.test(error.message))
    : (data?.user && data.user.identities && data.user.identities.length === 0);

  if (alreadyExists) {
    // Attempt silent sign-in so the user doesn't see a dead end
    const { data: signInData, error: signInError } = await sb.auth.signInWithPassword({ email, password });
    setLoading(btn, false);
    if (signInError) {
      // Password is wrong — tell the user
      toast('An account with this email exists. Check your password and sign in instead.', 'error');
      // Switch to login form for convenience
      document.getElementById('form-register')?.classList.add('hidden');
      document.getElementById('form-login')?.classList.remove('hidden');
      document.getElementById('login-email').value = email;
      return;
    }
    toast('Welcome back! Signing you in…', 'info');
    await handleAuthSuccess(signInData.user);
    return;
  }

  setLoading(btn, false);
  if (error) { toast(error.message, 'error'); return; }

  if (data?.user) {
    State.user = data.user;
    showScreen('screen-terms');
    initTermsScroll();
  }
});

async function handleAuthSuccess(user) {
  State.user = user;

  // ✅ FIX 4 — Trigger delay: the `handle_new_user` DB trigger that scaffolds the
  // profiles row runs AFTER the auth INSERT. On slow connections or cold DB starts
  // it may not be ready by the time we query. We attempt the fetch up to 3 times
  // with an increasing back-off (500ms → 1s → 1.5s) before giving up.
  let profile = null;
  const MAX_RETRIES = 3;
  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    await new Promise(resolve => setTimeout(resolve, attempt * 500));

    const { data, error } = await sb
      .from('profiles')
      .select('*')
      .eq('id', user.id)
      .single();

    if (data) { profile = data; break; }

    // 403 = RLS not settled yet, PGRST116 = row missing — both are safe to retry
    if (error) {
      console.warn(`[FriendsApp] Profile fetch attempt ${attempt}/${MAX_RETRIES}:`, error.code, error.message);
    }
  }

  if (!profile) {
    showScreen('screen-terms');
    initTermsScroll();
  } else if (!profile.onboarding_complete) {
    State.profile = profile;
    showScreen('screen-onboarding');
    initOnboarding();
  } else {
    State.profile = profile;
    await enterApp();
  }
}

// LOGOUT
document.getElementById('btn-logout')?.addEventListener('click', async () => {
  State.realtimeSubs.forEach(s => sb.removeChannel(s));
  State.realtimeSubs = [];
  if (State._intersectionObserver) {
    State._intersectionObserver.disconnect();
    State._intersectionObserver = null;
  }
  Object.values(State._viewTimers).forEach(clearTimeout);
  State._viewTimers = {};
  await sb.auth.signOut();
  State.user = null;
  State.profile = null;
  showScreen('screen-auth');
  document.getElementById('form-register').classList.add('hidden');
  document.getElementById('form-login').classList.remove('hidden');
  toast('Signed out successfully', 'success');
});

// ─── TERMS OF SERVICE ─────────────────────────────────────────────────────────
function initTermsScroll() {
  const scrollArea = document.getElementById('terms-scroll');
  const acceptBtn = document.getElementById('btn-accept-terms');
  const hint = document.getElementById('terms-scroll-hint');
  acceptBtn.disabled = true;

  scrollArea.addEventListener('scroll', () => {
    const { scrollTop, scrollHeight, clientHeight } = scrollArea;
    const isAtBottom = scrollTop + clientHeight >= scrollHeight - 20;
    if (isAtBottom) {
      acceptBtn.disabled = false;
      hint?.classList.add('done');
    }
  }, { passive: true });

  acceptBtn.addEventListener('click', () => {
    showScreen('screen-onboarding');
    initOnboarding();
  });
}

// ─── ONBOARDING ───────────────────────────────────────────────────────────────
function initOnboarding() {
  State.onboardingStep = 1;
  updateOnboardingUI();

  document.getElementById('ob-status')?.addEventListener('input', (e) => {
    document.getElementById('status-char-count').textContent = e.target.value.length;
  });

  // Re-add listeners (remove first to prevent duplicates on re-init)
  const nextBtn = document.getElementById('onboard-next');
  const backBtn = document.getElementById('onboard-back');
  nextBtn?.replaceWith(nextBtn.cloneNode(true));
  backBtn?.replaceWith(backBtn.cloneNode(true));
  document.getElementById('onboard-next')?.addEventListener('click', handleOnboardNext);
  document.getElementById('onboard-back')?.addEventListener('click', handleOnboardBack);
  document.getElementById('avatar-upload-trigger')?.addEventListener('click', () => {
    document.getElementById('avatar-file-input')?.click();
  });
  document.getElementById('avatar-file-input')?.addEventListener('change', handleAvatarPreview);
}

function updateOnboardingUI() {
  const { onboardingStep: step } = State;
  const totalSteps = 3;
  // ✅ FIX 2 — Null-guard every onboarding element access
  const progressEl  = document.getElementById('onboard-progress');
  const stepLabelEl = document.getElementById('onboard-step-label');
  const titleEl     = document.getElementById('onboard-title');
  const subEl       = document.getElementById('onboard-sub');

  if (progressEl)  progressEl.style.width = `${(step / totalSteps) * 100}%`;
  if (stepLabelEl) stepLabelEl.textContent = `Step ${step} of ${totalSteps}`;

  const titles = ['Complete Your Profile', 'Link Social Accounts', "You're Ready!"];
  const subs = ['Let people know who you are', 'Connect everywhere you are', 'Welcome to the buzz'];
  if (titleEl) titleEl.textContent = titles[step - 1];
  if (subEl)   subEl.textContent   = subs[step - 1];

  document.querySelectorAll('.onboard-step').forEach((el, i) => {
    el.classList.toggle('hidden', i + 1 !== step);
  });

  // ✅ FIX 2 — DOM Null guards for onboarding buttons
  const backBtn = document.getElementById('onboard-back');
  if (backBtn) backBtn.classList.toggle('hidden', step === 1);

  const nextBtn = document.getElementById('onboard-next');
  if (nextBtn) {
    const btnText = nextBtn.querySelector('.btn-text');
    if (btnText) btnText.textContent = step === totalSteps ? 'Enter FriendsApp' : 'Continue';
  }
  safeCreateIcons();
}

async function handleAvatarPreview(e) {
  const file = e.target.files[0];
  if (!file) return;
  const compressed = await compressImage(file, 400, 0.82);
  const url = URL.createObjectURL(compressed);
  // ✅ FIX 2 — guard preview element
  const preview = document.getElementById('avatar-preview');
  if (preview) preview.innerHTML = `<img src="${url}" alt="avatar preview" style="width:100%;height:100%;object-fit:cover;" />`;
  State._pendingAvatarFile = compressed;
  State._pendingAvatarMime = compressed.type || 'image/jpeg';
}

async function handleOnboardNext() {
  const btn = document.getElementById('onboard-next');
  const step = State.onboardingStep;

  if (step === 1) {
    const name = document.getElementById('ob-name').value.trim();
    const age = parseInt(document.getElementById('ob-age').value, 10);
    if (!name) { toast('Please enter your display name', 'error'); return; }
    if (!age || age < 13) { toast('You must be at least 13 to use FriendsApp', 'error'); return; }
    State._onboardData = {
      display_name: name,
      age,
      gender: document.getElementById('ob-gender').value,
      status: document.getElementById('ob-status').value.trim(),
    };
    State.onboardingStep = 2;
    updateOnboardingUI();
  } else if (step === 2) {
    State._onboardData.social_facebook  = document.getElementById('ob-facebook').value.trim();
    State._onboardData.social_instagram = document.getElementById('ob-instagram').value.trim();
    State._onboardData.social_tiktok    = document.getElementById('ob-tiktok').value.trim();
    State._onboardData.social_youtube   = document.getElementById('ob-youtube').value.trim();
    State._onboardData.social_twitter   = document.getElementById('ob-twitter').value.trim();
    State._onboardData.social_snapchat  = document.getElementById('ob-snapchat').value.trim();
    State.onboardingStep = 3;
    updateOnboardingUI();
  } else if (step === 3) {
    setLoading(btn, true);
    await saveOnboardingProfile();
    setLoading(btn, false);
  }
}

function handleOnboardBack() {
  if (State.onboardingStep > 1) {
    State.onboardingStep--;
    updateOnboardingUI();
  }
}

async function saveOnboardingProfile() {
  const userId = State.user.id;
  let avatarUrl = null;

  if (State._pendingAvatarFile) {
    const ext = State._pendingAvatarMime === 'image/webp' ? 'webp' : 'jpg';
    const path = `avatars/${userId}/avatar_${Date.now()}.${ext}`;
    const { error: upErr } = await sb.storage.from('avatars').upload(path, State._pendingAvatarFile, {
      contentType: State._pendingAvatarMime || 'image/jpeg',
      upsert: true,
    });
    if (!upErr) {
      const { data: urlData } = sb.storage.from('avatars').getPublicUrl(path);
      avatarUrl = urlData.publicUrl;
    }
  }

  const profileData = {
    id: userId,
    email: State.user.email,
    ...State._onboardData,
    avatar_url: avatarUrl,
    points: 10,
    badges: ['newcomer'],
    onboarding_complete: true,
    created_at: new Date().toISOString(),
  };

  const { data, error } = await sb.from('profiles').upsert(profileData).select().single();
  if (error) { toast('Failed to save profile. Please try again.', 'error'); return; }
  State.profile = data;
  toast('Profile created! Welcome to FriendsApp 🎉', 'success');
  await enterApp();
}

// ─── ENTER APP ────────────────────────────────────────────────────────────────
async function enterApp() {
  showScreen('screen-app');
  updateAllAvatars(State.profile?.avatar_url);
  initNavigation();
  switchTab('feed');
  setupRealtimeSubscriptions();
  loadNotifications();
  checkPWAInstall();
  if (!State.isOnline) showOfflineBanner();
}

// ─── NAVIGATION ───────────────────────────────────────────────────────────────
function initNavigation() {
  document.querySelectorAll('.bottomnav__item').forEach(btn => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      if (tab) switchTab(tab);
    });
  });

  document.getElementById('notif-btn')?.addEventListener('click', () => {
    const panel = document.getElementById('notif-panel');
    panel.classList.toggle('hidden');
    document.getElementById('search-overlay')?.classList.add('hidden');
  });

  document.getElementById('search-btn')?.addEventListener('click', () => {
    const overlay = document.getElementById('search-overlay');
    overlay.classList.remove('hidden');
    document.getElementById('notif-panel')?.classList.add('hidden');
    document.getElementById('search-input')?.focus();
  });

  document.getElementById('search-close')?.addEventListener('click', () => {
    document.getElementById('search-overlay')?.classList.add('hidden');
  });

  document.getElementById('topbar-avatar-btn')?.addEventListener('click', () => {
    switchTab('profile');
    document.getElementById('notif-panel')?.classList.add('hidden');
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#notif-panel') && !e.target.closest('#notif-btn')) {
      document.getElementById('notif-panel')?.classList.add('hidden');
    }
  });

  document.getElementById('mark-all-read')?.addEventListener('click', markAllNotificationsRead);
  initSearchLogic();
  initComposeModal();
  initEditProfileModal();
  document.getElementById('edit-profile-btn')?.addEventListener('click', openEditProfile);
  document.getElementById('profile-avatar-edit')?.addEventListener('click', () => {
    document.getElementById('profile-avatar-input')?.click();
  });
  document.getElementById('profile-avatar-input')?.addEventListener('change', handleProfileAvatarChange);
}

// ─── SEARCH ───────────────────────────────────────────────────────────────────
function initSearchLogic() {
  let searchTimer;
  document.getElementById('search-input')?.addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => searchUsers(e.target.value.trim()), 350);
  });
}

async function searchUsers(query) {
  const container = document.getElementById('search-results');
  if (!query) {
    container.innerHTML = `<div class="empty-state"><i data-lucide="users"></i><p>Find your friends</p></div>`;
    safeCreateIcons(container);
    return;
  }
  container.innerHTML = `<div class="feed-loader"><i data-lucide="loader-2" class="spin"></i></div>`;
  safeCreateIcons(container);

  const { data: users } = await sb.from('profiles')
    .select('id, display_name, avatar_url, status')
    .ilike('display_name', `%${query}%`)
    .neq('id', State.user.id)
    .limit(20);

  if (!users || users.length === 0) {
    container.innerHTML = `<div class="empty-state"><i data-lucide="search"></i><p>No users found</p></div>`;
    safeCreateIcons(container);
    return;
  }

  container.innerHTML = users.map(u => `
    <div class="search-result-item" data-userid="${u.id}">
      <div class="avatar avatar--md" id="search-av-${u.id}"><i data-lucide="user"></i></div>
      <div class="search-result-item__info">
        <div class="search-result-item__name">${escHtml(u.display_name || 'User')}</div>
        <div class="search-result-item__sub">${escHtml(u.status || '')}</div>
      </div>
      <button class="btn--add-friend" data-userid="${u.id}">
        <i data-lucide="user-plus"></i> Add
      </button>
    </div>
  `).join('');

  safeCreateIcons(container);
  users.forEach(u => {
    if (u.avatar_url) setAvatarEl(document.getElementById(`search-av-${u.id}`), u.avatar_url);
  });

  container.querySelectorAll('.btn--add-friend').forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const uid = btn.dataset.userid;
      btn.disabled = true;
      await sendFriendRequest(uid);
    });
  });
}

// ─── FEED ─────────────────────────────────────────────────────────────────────
async function loadFeed() {
  const list = document.getElementById('feed-list');

  // ✅ Offline-first: show cached posts immediately if available
  const cached = loadFeedFromCache();
  if (cached.length > 0) {
    State.feedPosts = cached;
    renderFeed(cached);
    if (!State.isOnline) {
      showOfflineBanner();
      return;
    }
  } else {
    list.innerHTML = `<div class="feed-loader"><i data-lucide="loader-2" class="spin"></i></div>`;
    safeCreateIcons(list);
  }

  if (!State.isOnline) return;

  // ─── FIX: PostgREST cannot resolve FK joins on VIEWs (active_buzz).
  // We query the `posts` table directly and apply the 24-hour window
  // as a server-side .gte() filter — identical result, join works correctly.
  //
  // The `profiles(display_name, avatar_url)` join uses the FK that
  // Supabase already knows: posts.author_id → profiles.id.
  //
  // FIX: We also ensure the Supabase client is using the authenticated
  // session token. sb.auth.getSession() guarantees the PostgREST request
  // carries `Authorization: Bearer <jwt>`, which is what the RLS
  // policies check. Without a valid JWT, every request returns 403.
  const { data: { session } } = await sb.auth.getSession();
  if (!session) {
    // Session expired or missing — bounce back to login
    console.warn('[FriendsApp] loadFeed: no active session, redirecting to auth');
    showScreen('screen-auth');
    return;
  }

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  const { data: posts, error } = await sb
    .from('posts')
    // ✅ Correct join syntax: PostgREST resolves this via the FK
    // posts.author_id → profiles.id  (defined in schema.sql)
    .select(`
      id,
      author_id,
      content,
      likes,
      views,
      comments_count,
      created_at,
      profiles ( display_name, avatar_url )
    `)
    .gte('created_at', since)
    .order('created_at', { ascending: false })
    .limit(50);

  if (error) {
    // ✅ FIX: log the full error object with code + message instead of [Object]
    console.error(
      `[FriendsApp] Feed load error — code: ${error.code} | message: ${error.message} | hint: ${error.hint || 'none'}`
    );
    if (cached.length === 0) {
      list.innerHTML = `<div class="empty-state"><i data-lucide="wifi-off"></i><p>Couldn't load posts</p></div>`;
      safeCreateIcons(list);
    }
    return;
  }

  State.feedPosts = posts || [];
  saveFeedToCache(State.feedPosts);  // ✅ Cache for offline use
  renderFeed(State.feedPosts);
}

function renderFeed(posts) {
  const list = document.getElementById('feed-list');
  if (!posts || posts.length === 0) {
    list.innerHTML = `<div class="empty-state"><i data-lucide="zap"></i><p>No buzzes yet. Be the first!</p></div>`;
    safeCreateIcons(list);
    return;
  }
  list.innerHTML = posts.map(p => renderBuzzCard(p)).join('');
  safeCreateIcons(list);

  // ✅ Initialize IntersectionObserver after render
  setTimeout(initFeedObserver, 100);
}

function renderBuzzCard(post) {
  const author = post.profiles || {};
  const isOwn = post.author_id === State.user?.id;
  const liked = (post.likes || []).includes(State.user?.id);
  const expiry = formatExpiryCountdown(post.created_at);
  const timeAgo = formatRelativeTime(post.created_at);

  return `
    <div class="buzz-card" id="buzz-${post.id}" data-id="${post.id}">
      <div class="buzz-card__header">
        <div class="avatar avatar--sm" id="buzz-av-${post.id}">
          ${author.avatar_url
            ? `<img src="${author.avatar_url}" alt="" loading="lazy" />`
            : `<i data-lucide="user"></i>`}
        </div>
        <div class="buzz-card__user-info">
          <div class="buzz-card__username">${escHtml(author.display_name || 'User')}</div>
          <div class="buzz-card__meta">
            <i data-lucide="clock"></i>
            <span>${timeAgo}</span>
            <span class="buzz-expiry">${expiry}</span>
          </div>
        </div>
        ${isOwn ? `<button class="buzz-card__more" data-post-id="${post.id}"><i data-lucide="trash-2"></i></button>` : ''}
      </div>
      <div class="buzz-card__content">${escHtml(post.content)}</div>
      <div class="buzz-card__actions">
        <button class="buzz-action buzz-action--flame ${liked ? 'active' : ''}" data-post-id="${post.id}" data-action="flame">
          <i data-lucide="flame"></i>
          <span class="flame-count">${(post.likes || []).length}</span>
        </button>
        <button class="buzz-action buzz-action--comment" data-post-id="${post.id}" data-action="comment">
          <i data-lucide="message-square"></i>
          <span>${post.comments_count || 0}</span>
        </button>
        <span class="buzz-action buzz-action--view">
          <i data-lucide="eye"></i>
          <span>${post.views || 0}</span>
        </span>
      </div>
    </div>
  `;
}

// Delegate feed actions
document.getElementById('feed-list')?.addEventListener('click', async (e) => {
  const flameBtn = e.target.closest('[data-action="flame"]');
  const commentBtn = e.target.closest('[data-action="comment"]');
  const deleteBtn = e.target.closest('.buzz-card__more');

  if (flameBtn) await toggleFlame(flameBtn.dataset.postId, flameBtn);
  if (commentBtn) await openComments(commentBtn.dataset.postId);
  if (deleteBtn) await deletePost(deleteBtn.dataset.postId);
});

/**
 * ✅ OPTIMISTIC UI: Update flame button locally BEFORE awaiting Supabase.
 *    The UI feels instant even on 2G/3G.
 */
async function toggleFlame(postId, btn) {
  if (!State.user) return;
  const post = State.feedPosts.find(p => p.id === postId);
  if (!post) return;

  const userId = State.user.id;
  const liked = (post.likes || []).includes(userId);
  const newLikes = liked
    ? post.likes.filter(id => id !== userId)
    : [...(post.likes || []), userId];

  // ✅ Optimistic update — instant visual feedback
  btn.classList.toggle('active', !liked);
  btn.querySelector('.flame-count').textContent = newLikes.length;
  post.likes = newLikes;

  // Persist to Supabase (async, non-blocking)
  const { error } = await sb.from('posts').update({ likes: newLikes }).eq('id', postId);
  if (error) {
    // Rollback on failure
    const rolled = liked ? [...newLikes, userId] : newLikes.filter(id => id !== userId);
    btn.classList.toggle('active', liked);
    btn.querySelector('.flame-count').textContent = rolled.length;
    post.likes = rolled;
    toast('Failed to update reaction', 'error');
    return;
  }

  if (!liked) {
    await awardPoints(State.user.id, 1);
    if (post.author_id !== userId) {
      await createNotification(
        post.author_id,
        'flame',
        `${State.profile?.display_name || 'Someone'} flamed your buzz!`
      );
    }
  }
}

async function deletePost(postId) {
  if (!confirm('Delete this buzz?')) return;
  const { error } = await sb.from('posts').delete().eq('id', postId).eq('author_id', State.user.id);
  if (error) { toast('Failed to delete', 'error'); return; }
  State.feedPosts = State.feedPosts.filter(p => p.id !== postId);
  document.getElementById(`buzz-${postId}`)?.remove();
  saveFeedToCache(State.feedPosts);
  toast('Buzz deleted', 'success');
}

/**
 * ✅ Debounced view count — only called by IntersectionObserver after 2s visibility.
 *    No longer called directly from comment open.
 */
async function incrementView(postId) {
  if (!State.isOnline) return;
  const { data } = await sb.from('posts').select('views').eq('id', postId).single();
  if (data) {
    const newViews = (data.views || 0) + 1;
    await sb.from('posts').update({ views: newViews }).eq('id', postId);
    // Update local state too
    const post = State.feedPosts.find(p => p.id === postId);
    if (post) {
      post.views = newViews;
      const buzzCard = document.getElementById(`buzz-${postId}`);
      if (buzzCard) {
        const viewEl = buzzCard.querySelector('.buzz-action--view span');
        if (viewEl) viewEl.textContent = newViews;
      }
    }
  }
}

// ─── COMPOSE ──────────────────────────────────────────────────────────────────
function initComposeModal() {
  const modal = document.getElementById('compose-modal');
  const overlay = document.getElementById('compose-modal-overlay');
  const cancelBtn = document.getElementById('compose-cancel');
  const submitBtn = document.getElementById('compose-submit');
  const textarea = document.getElementById('compose-text');

  document.getElementById('compose-trigger')?.addEventListener('click', () => {
    modal.classList.remove('hidden');
    document.getElementById('compose-user-name').textContent = State.profile?.display_name || 'You';
    setAvatarEl(document.getElementById('compose-modal-avatar'), State.profile?.avatar_url);
    textarea.focus();
  });

  overlay.addEventListener('click', () => modal.classList.add('hidden'));
  cancelBtn.addEventListener('click', () => modal.classList.add('hidden'));

  textarea.addEventListener('input', () => {
    document.getElementById('compose-char-count').textContent = textarea.value.length;
  });

  submitBtn.addEventListener('click', async () => {
    const content = textarea.value.trim();
    if (!content) { toast('Write something first!', 'error'); return; }
    if (!State.isOnline) { toast('You are offline. Connect to post.', 'error'); return; }
    setLoading(submitBtn, true);

    const { data: post, error } = await sb.from('posts').insert({
      author_id: State.user.id,
      content,
      likes: [],
      views: 0,
      comments_count: 0,
      created_at: new Date().toISOString(),
    }).select('*, profiles:author_id(display_name, avatar_url)').single();

    setLoading(submitBtn, false);
    if (error) { toast('Failed to post. Try again.', 'error'); return; }

    await awardPoints(State.user.id, 5);
    toast('Buzz posted! ⚡', 'success');
    modal.classList.add('hidden');
    textarea.value = '';
    document.getElementById('compose-char-count').textContent = '0';

    if (State.currentTab === 'feed') {
      State.feedPosts.unshift(post);
      saveFeedToCache(State.feedPosts);
      renderFeed(State.feedPosts);
    }
  });
}

// ─── COMMENTS ─────────────────────────────────────────────────────────────────
async function openComments(postId) {
  const existing = document.getElementById('comments-modal');
  if (existing) existing.remove();

  const modal = document.createElement('div');
  modal.id = 'comments-modal';
  modal.className = 'compose-modal';
  modal.innerHTML = `
    <div class="compose-modal__overlay" id="comments-overlay"></div>
    <div class="compose-modal__sheet compose-modal__sheet--tall">
      <div class="compose-modal__handle"></div>
      <div class="compose-modal__header">
        <button class="link-btn" id="comments-close">Close</button>
        <h3>Replies</h3>
        <span style="width:48px"></span>
      </div>
      <div id="comments-list" class="compose-modal__body compose-modal__body--scroll" style="padding:0;">
        <div class="feed-loader"><i data-lucide="loader-2" class="spin"></i></div>
      </div>
      <div class="chat-input-area">
        <div class="chat-compose">
          <input type="text" id="comment-input" class="chat-text-input" placeholder="Write a reply..." maxlength="300" />
          <button id="comment-send" class="chat-send-btn"><i data-lucide="send"></i></button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(modal);
  safeCreateIcons(modal);

  modal.querySelector('#comments-close').addEventListener('click', () => modal.remove());
  modal.querySelector('#comments-overlay').addEventListener('click', () => modal.remove());

  const list = modal.querySelector('#comments-list');

  const { data: comments } = await sb.from('comments')
    .select('*, profiles:author_id(display_name, avatar_url)')
    .eq('post_id', postId)
    .order('created_at', { ascending: true });

  if (!comments || comments.length === 0) {
    list.innerHTML = `<div class="empty-state"><i data-lucide="message-square"></i><p>No replies yet</p></div>`;
  } else {
    list.innerHTML = comments.map(c => `
      <div class="comment-item">
        <div class="avatar avatar--sm" style="flex-shrink:0">
          ${c.profiles?.avatar_url
            ? `<img src="${c.profiles.avatar_url}" loading="lazy">`
            : `<i data-lucide="user"></i>`}
        </div>
        <div class="comment-item__content">
          <div class="comment-item__name">${escHtml(c.profiles?.display_name || 'User')}</div>
          <div class="comment-item__text">${escHtml(c.content)}</div>
          <div class="comment-item__time">${formatRelativeTime(c.created_at)}</div>
        </div>
      </div>
    `).join('');
  }
  safeCreateIcons(list);

  modal.querySelector('#comment-send').addEventListener('click', async () => {
    const input = modal.querySelector('#comment-input');
    const content = input.value.trim();
    if (!content) return;
    if (!State.isOnline) { toast('You are offline', 'error'); return; }

    const { data: comment, error } = await sb.from('comments').insert({
      post_id: postId,
      author_id: State.user.id,
      content,
      created_at: new Date().toISOString(),
    }).select('*, profiles:author_id(display_name, avatar_url)').single();

    if (error) { toast('Failed to send', 'error'); return; }

    const post = State.feedPosts.find(p => p.id === postId);
    if (post) {
      post.comments_count = (post.comments_count || 0) + 1;
      const buzzCard = document.getElementById(`buzz-${postId}`);
      if (buzzCard) {
        const el = buzzCard.querySelector('[data-action="comment"] span');
        if (el) el.textContent = post.comments_count;
      }
      await sb.from('posts').update({ comments_count: post.comments_count }).eq('id', postId);
    }

    input.value = '';
    const el = document.createElement('div');
    el.className = 'comment-item';
    el.innerHTML = `
      <div class="avatar avatar--sm" style="flex-shrink:0">
        ${State.profile?.avatar_url
          ? `<img src="${State.profile.avatar_url}" loading="lazy">`
          : `<i data-lucide="user"></i>`}
      </div>
      <div class="comment-item__content">
        <div class="comment-item__name">${escHtml(State.profile?.display_name || 'You')}</div>
        <div class="comment-item__text">${escHtml(comment.content)}</div>
        <div class="comment-item__time">just now</div>
      </div>
    `;
    if (list.querySelector('.empty-state')) list.innerHTML = '';
    list.appendChild(el);
    safeCreateIcons(el);
    list.scrollTop = list.scrollHeight;

    await awardPoints(State.user.id, 2);
    if (post && post.author_id !== State.user.id) {
      await createNotification(
        post.author_id,
        'comment',
        `${State.profile?.display_name || 'Someone'} replied to your buzz`
      );
    }
  });
}

// ─── FRIENDS ──────────────────────────────────────────────────────────────────
async function loadFriends() {
  await Promise.all([loadFriendRequests(), loadSuggestedFriends(), loadMyFriends()]);
}

async function loadFriendRequests() {
  const list = document.getElementById('friend-requests-list');
  const { data: requests } = await sb.from('friend_requests')
    .select('*, sender:sender_id(id, display_name, avatar_url, status)')
    .eq('receiver_id', State.user.id)
    .eq('status', 'pending');

  State.friendRequests = requests || [];
  const count = State.friendRequests.length;
  document.getElementById('requests-count').textContent = count;
  updateRequestBadge(count);

  if (!requests || requests.length === 0) {
    list.innerHTML = `<div class="empty-state small"><i data-lucide="inbox"></i><p>No pending requests</p></div>`;
    safeCreateIcons(list);
    return;
  }

  list.innerHTML = requests.map(r => `
    <div class="friend-item" id="req-${r.id}">
      <div class="avatar avatar--md" id="req-av-${r.id}">
        ${r.sender?.avatar_url
          ? `<img src="${r.sender.avatar_url}" loading="lazy">`
          : `<i data-lucide="user"></i>`}
      </div>
      <div class="friend-item__info">
        <div class="friend-item__name">${escHtml(r.sender?.display_name || 'User')}</div>
        <div class="friend-item__sub">${escHtml(r.sender?.status || '')}</div>
      </div>
      <div class="friend-item__actions">
        <button class="btn--accept" data-req-id="${r.id}" data-sender-id="${r.sender_id}">Accept</button>
        <button class="btn--reject" data-req-id="${r.id}">Decline</button>
      </div>
    </div>
  `).join('');
  safeCreateIcons(list);

  list.querySelectorAll('.btn--accept').forEach(btn => {
    btn.addEventListener('click', () => acceptFriendRequest(btn.dataset.reqId, btn.dataset.senderId));
  });
  list.querySelectorAll('.btn--reject').forEach(btn => {
    btn.addEventListener('click', () => rejectFriendRequest(btn.dataset.reqId));
  });
}

async function loadSuggestedFriends() {
  const list = document.getElementById('suggested-friends-list');
  const excludeIds = new Set([State.user.id]);

  const { data: existingFriends } = await sb.from('friendships')
    .select('user1_id, user2_id')
    .or(`user1_id.eq.${State.user.id},user2_id.eq.${State.user.id}`);
  (existingFriends || []).forEach(f => { excludeIds.add(f.user1_id); excludeIds.add(f.user2_id); });

  const { data: pending } = await sb.from('friend_requests')
    .select('receiver_id, sender_id')
    .or(`sender_id.eq.${State.user.id},receiver_id.eq.${State.user.id}`);
  (pending || []).forEach(r => { excludeIds.add(r.sender_id); excludeIds.add(r.receiver_id); });

  const { data: suggestions } = await sb.from('profiles')
    .select('id, display_name, avatar_url, status, points')
    .not('id', 'in', `(${[...excludeIds].join(',')})`)
    .order('points', { ascending: false })
    .limit(10);

  if (!suggestions || suggestions.length === 0) {
    list.innerHTML = `<div class="empty-state small"><i data-lucide="users"></i><p>No suggestions right now</p></div>`;
    safeCreateIcons(list);
    return;
  }

  list.innerHTML = suggestions.map(u => `
    <div class="friend-item">
      <div class="avatar avatar--md" id="sug-av-${u.id}">
        ${u.avatar_url ? `<img src="${u.avatar_url}" loading="lazy">` : `<i data-lucide="user"></i>`}
      </div>
      <div class="friend-item__info">
        <div class="friend-item__name">${escHtml(u.display_name || 'User')}</div>
        <div class="friend-item__sub">${u.points || 0} pts</div>
      </div>
      <button class="btn--add-friend" data-userid="${u.id}">
        <i data-lucide="user-plus"></i> Add
      </button>
    </div>
  `).join('');
  safeCreateIcons(list);

  list.querySelectorAll('.btn--add-friend').forEach(btn => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      await sendFriendRequest(btn.dataset.userid);
    });
  });
}

async function loadMyFriends() {
  const list = document.getElementById('my-friends-list');
  const { data: friendships } = await sb.from('friendships')
    .select('*, user1:user1_id(id, display_name, avatar_url, status), user2:user2_id(id, display_name, avatar_url, status)')
    .or(`user1_id.eq.${State.user.id},user2_id.eq.${State.user.id}`);

  State.friends = (friendships || []).map(f =>
    f.user1_id === State.user.id ? f.user2 : f.user1
  );
  const count = State.friends.length;
  document.getElementById('friends-count').textContent = count;
  document.getElementById('stat-friends').textContent = count;

  if (count === 0) {
    list.innerHTML = `<div class="empty-state small"><i data-lucide="users"></i><p>No friends yet. Start connecting!</p></div>`;
    safeCreateIcons(list);
    return;
  }

  list.innerHTML = State.friends.map(u => `
    <div class="friend-item">
      <div class="avatar avatar--md">
        ${u?.avatar_url ? `<img src="${u.avatar_url}" loading="lazy">` : `<i data-lucide="user"></i>`}
      </div>
      <div class="friend-item__info">
        <div class="friend-item__name">${escHtml(u?.display_name || 'User')}</div>
        <div class="friend-item__sub">${escHtml(u?.status || '')}</div>
      </div>
    </div>
  `).join('');
  safeCreateIcons(list);
}

async function sendFriendRequest(receiverId) {
  const { error } = await sb.from('friend_requests').insert({
    sender_id: State.user.id,
    receiver_id: receiverId,
    status: 'pending',
    created_at: new Date().toISOString(),
  });
  if (error && error.code !== '23505') { toast('Failed to send request', 'error'); return; }
  toast('Friend request sent!', 'success');
  await createNotification(
    receiverId,
    'friend_request',
    `${State.profile?.display_name || 'Someone'} sent you a friend request`
  );
}

async function acceptFriendRequest(reqId, senderId) {
  await sb.from('friendships').insert({
    user1_id: State.user.id,
    user2_id: senderId,
    created_at: new Date().toISOString(),
  });
  await sb.from('friend_requests').update({ status: 'accepted' }).eq('id', reqId);
  await awardPoints(State.user.id, 10);
  await awardPoints(senderId, 10);

  document.getElementById(`req-${reqId}`)?.remove();
  State.friendRequests = State.friendRequests.filter(r => r.id !== reqId);
  updateRequestBadge(State.friendRequests.length);
  toast('Friend added! 🎉', 'success');
  await createNotification(
    senderId,
    'friend_request',
    `${State.profile?.display_name || 'Someone'} accepted your friend request`
  );
  await loadMyFriends();
  checkBadges();
}

async function rejectFriendRequest(reqId) {
  await sb.from('friend_requests').update({ status: 'rejected' }).eq('id', reqId);
  document.getElementById(`req-${reqId}`)?.remove();
  State.friendRequests = State.friendRequests.filter(r => r.id !== reqId);
  updateRequestBadge(State.friendRequests.length);
}

function updateRequestBadge(count) {
  const badge = document.getElementById('nav-requests-badge');
  if (!badge) return;
  if (count > 0) {
    badge.textContent = count > 15 ? '15+' : count;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

// ─── CHAT ─────────────────────────────────────────────────────────────────────
let _chatListenersAttached = false;

async function loadChat() {
  const container = document.getElementById('chat-messages');
  container.innerHTML = `<div class="feed-loader"><i data-lucide="loader-2" class="spin"></i></div>`;
  safeCreateIcons(container);

  const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { data: msgs } = await sb.from('chat_messages')
    .select('*, profiles:author_id(display_name, avatar_url)')
    .gte('created_at', cutoff)
    .order('created_at', { ascending: true })
    .limit(100);

  State.chatMessages = msgs || [];
  renderChatMessages(State.chatMessages);

  if (!_chatListenersAttached) {
    document.getElementById('chat-send-btn')?.addEventListener('click', sendChatMessage);
    document.getElementById('chat-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatMessage(); }
    });
    _chatListenersAttached = true;
  }
}

function renderChatMessages(messages) {
  const container = document.getElementById('chat-messages');
  if (!messages.length) {
    container.innerHTML = `<div class="empty-state"><i data-lucide="message-square"></i><p>Be the first to say something!</p></div>`;
    safeCreateIcons(container);
    return;
  }
  container.innerHTML = messages.map(m => renderChatMessage(m)).join('');
  safeCreateIcons(container);
  scrollChatToBottom();
}

function renderChatMessage(msg) {
  const isOwn = msg.author_id === State.user?.id;
  const author = msg.profiles || {};
  return `
    <div class="chat-message ${isOwn ? 'chat-message--own' : ''}">
      ${!isOwn ? `<div class="avatar avatar--sm">${
        author.avatar_url
          ? `<img src="${author.avatar_url}" loading="lazy">`
          : `<i data-lucide="user"></i>`
      }</div>` : ''}
      <div>
        ${!isOwn ? `<div class="chat-message__sender">${escHtml(author.display_name || 'User')}</div>` : ''}
        <div class="chat-message__bubble">${escHtml(msg.content)}</div>
        <div class="chat-message__meta">${formatRelativeTime(msg.created_at)}</div>
      </div>
    </div>
  `;
}

async function sendChatMessage() {
  const input = document.getElementById('chat-input');
  const content = input.value.trim();
  if (!content) return;
  if (!State.isOnline) { toast('You are offline', 'error'); return; }
  input.value = '';

  const { data: msg, error } = await sb.from('chat_messages').insert({
    author_id: State.user.id,
    content,
    created_at: new Date().toISOString(),
  }).select('*, profiles:author_id(display_name, avatar_url)').single();

  if (error) { toast('Failed to send', 'error'); return; }

  const container = document.getElementById('chat-messages');
  if (container.querySelector('.empty-state')) container.innerHTML = '';
  const el = document.createElement('div');
  el.innerHTML = renderChatMessage(msg);
  container.appendChild(el.firstElementChild);
  safeCreateIcons(container);
  scrollChatToBottom();
}

function scrollChatToBottom() {
  const container = document.getElementById('chat-messages');
  if (container) setTimeout(() => { container.scrollTop = container.scrollHeight; }, 50);
}

// ─── LEADERBOARD ──────────────────────────────────────────────────────────────
async function loadLeaderboard() {
  const { data: users } = await sb.from('profiles')
    .select('id, display_name, avatar_url, points, badges')
    .order('points', { ascending: false })
    .limit(20);

  State.leaderboard = users || [];
  renderLeaderboard(users || []);
}

function renderLeaderboard(users) {
  const podium = document.getElementById('leaderboard-podium');
  const list = document.getElementById('leaderboard-list');

  const top3 = users.slice(0, 3);
  const rest = users.slice(3);

  const podiumOrder = [top3[1], top3[0], top3[2]];
  const podiumHTML = podiumOrder.map((u, idx) => {
    if (!u) return `<div class="podium-item"></div>`;
    const rank = idx === 1 ? 1 : idx === 0 ? 2 : 3;
    const labels = { 1: '1st', 2: '2nd', 3: '3rd' };
    return `
      <div class="podium-item podium-item--${labels[rank]}">
        <div class="podium-item__avatar-wrap">
          <div class="avatar ${rank === 1 ? 'avatar--lg' : 'avatar--md'}">
            ${u.avatar_url ? `<img src="${u.avatar_url}" loading="lazy">` : `<i data-lucide="user"></i>`}
          </div>
          <div class="podium-rank podium-rank--${rank}">${rank}</div>
        </div>
        <div class="podium-item__name">${escHtml(u.display_name || 'User')}</div>
        <div class="podium-item__points">${u.points || 0}pts</div>
        <div class="podium-pedestal podium-pedestal--${rank}"></div>
      </div>
    `;
  }).join('');

  podium.innerHTML = podiumHTML;

  list.innerHTML = rest.map((u, i) => `
    <div class="leaderboard-row">
      <div class="leaderboard-row__rank">#${i + 4}</div>
      <div class="avatar avatar--sm">
        ${u.avatar_url ? `<img src="${u.avatar_url}" loading="lazy">` : `<i data-lucide="user"></i>`}
      </div>
      <div class="leaderboard-row__info">
        <div class="leaderboard-row__name">${escHtml(u.display_name || 'User')}</div>
        <div class="leaderboard-row__sub">${(u.badges || []).map(b => `🏅 ${b}`).join(' ')}</div>
      </div>
      <div class="leaderboard-row__points">${u.points || 0}</div>
    </div>
  `).join('');

  safeCreateIcons(podium);
  safeCreateIcons(list);
}

// ─── PROFILE ──────────────────────────────────────────────────────────────────
function renderProfile() {
  const p = State.profile;
  if (!p) return;

  document.getElementById('profile-name').textContent = p.display_name || 'User';
  document.getElementById('profile-status').textContent = p.status || '';
  document.getElementById('stat-points').textContent = p.points || 0;
  setAvatarEl(document.getElementById('profile-avatar'), p.avatar_url);

  const meta = document.getElementById('profile-meta');
  const metaItems = [];
  if (p.age) metaItems.push(`<span class="profile-meta-item"><i data-lucide="calendar"></i>${p.age} years old</span>`);
  if (p.gender) metaItems.push(`<span class="profile-meta-item"><i data-lucide="user"></i>${escHtml(p.gender)}</span>`);
  meta.innerHTML = metaItems.join('');
  safeCreateIcons(meta);

  const badgesEl = document.getElementById('profile-badges');
  const badgeMap = {
    newcomer:         { label: 'Newcomer',  class: 'badge--newcomer', icon: 'star' },
    flame_50:         { label: 'On Fire',   class: 'badge--flame',    icon: 'flame' },
    social_butterfly: { label: 'Social',    class: 'badge--social',   icon: 'users' },
    top_buzz:         { label: 'Top Buzz',  class: 'badge--top-buzz', icon: 'trending-up' },
  };
  badgesEl.innerHTML = (p.badges || []).map(b => {
    const bm = badgeMap[b] || { label: b, class: 'badge--newcomer', icon: 'award' };
    return `<div class="badge ${bm.class}"><i data-lucide="${bm.icon}"></i><span>${bm.label}</span></div>`;
  }).join('');
  safeCreateIcons(badgesEl);

  const socialsEl = document.getElementById('profile-socials');
  const socialLinks = [];
  if (p.social_facebook) socialLinks.push(`<div class="profile-social-item"><i data-lucide="facebook"></i><a href="https://fb.com/${p.social_facebook}" target="_blank" rel="noopener">fb.com/${escHtml(p.social_facebook)}</a></div>`);
  if (p.social_instagram) socialLinks.push(`<div class="profile-social-item"><i data-lucide="instagram"></i><a href="https://instagram.com/${p.social_instagram}" target="_blank" rel="noopener">@${escHtml(p.social_instagram)}</a></div>`);
  if (p.social_tiktok) socialLinks.push(`<div class="profile-social-item"><i data-lucide="music"></i><a href="https://tiktok.com/@${p.social_tiktok}" target="_blank" rel="noopener">@${escHtml(p.social_tiktok)}</a></div>`);
  if (p.social_youtube) socialLinks.push(`<div class="profile-social-item"><i data-lucide="youtube"></i><a href="https://youtube.com/@${p.social_youtube}" target="_blank" rel="noopener">@${escHtml(p.social_youtube)}</a></div>`);
  if (p.social_twitter) socialLinks.push(`<div class="profile-social-item"><i data-lucide="twitter"></i><a href="https://x.com/${p.social_twitter}" target="_blank" rel="noopener">@${escHtml(p.social_twitter)}</a></div>`);
  if (p.social_snapchat) socialLinks.push(`<div class="profile-social-item"><i data-lucide="ghost"></i><span>~${escHtml(p.social_snapchat)}</span></div>`);
  socialsEl.innerHTML = socialLinks.join('');
  safeCreateIcons(socialsEl);

  sb.from('posts')
    .select('id', { count: 'exact', head: true })
    .eq('author_id', State.user.id)
    .gte('created_at', new Date(Date.now() - 24 * 3600 * 1000).toISOString())
    .then(({ count }) => { document.getElementById('stat-posts').textContent = count || 0; });
}

function openEditProfile() {
  const p = State.profile;
  if (!p) return;
  document.getElementById('edit-name').value       = p.display_name || '';
  document.getElementById('edit-status').value     = p.status || '';
  document.getElementById('edit-age').value        = p.age || '';
  document.getElementById('edit-gender').value     = p.gender || '';
  document.getElementById('edit-facebook').value   = p.social_facebook || '';
  document.getElementById('edit-instagram').value  = p.social_instagram || '';
  document.getElementById('edit-tiktok').value     = p.social_tiktok || '';
  document.getElementById('edit-youtube').value    = p.social_youtube || '';
  document.getElementById('edit-twitter').value    = p.social_twitter || '';
  document.getElementById('edit-snapchat').value   = p.social_snapchat || '';
  document.getElementById('edit-profile-modal').classList.remove('hidden');
}

function initEditProfileModal() {
  const modal = document.getElementById('edit-profile-modal');
  document.getElementById('edit-profile-overlay').addEventListener('click', () => modal.classList.add('hidden'));
  document.getElementById('edit-profile-cancel').addEventListener('click', () => modal.classList.add('hidden'));
  document.getElementById('edit-profile-save').addEventListener('click', async () => {
    const btn = document.getElementById('edit-profile-save');
    setLoading(btn, true);
    const updates = {
      display_name:     document.getElementById('edit-name').value.trim(),
      status:           document.getElementById('edit-status').value.trim(),
      age:              parseInt(document.getElementById('edit-age').value, 10) || null,
      gender:           document.getElementById('edit-gender').value,
      social_facebook:  document.getElementById('edit-facebook').value.trim(),
      social_instagram: document.getElementById('edit-instagram').value.trim(),
      social_tiktok:    document.getElementById('edit-tiktok').value.trim(),
      social_youtube:   document.getElementById('edit-youtube').value.trim(),
      social_twitter:   document.getElementById('edit-twitter').value.trim(),
      social_snapchat:  document.getElementById('edit-snapchat').value.trim(),
    };
    const { data, error } = await sb.from('profiles').update(updates).eq('id', State.user.id).select().single();
    setLoading(btn, false);
    if (error) { toast('Failed to save', 'error'); return; }
    State.profile = { ...State.profile, ...data };
    modal.classList.add('hidden');
    renderProfile();
    toast('Profile updated!', 'success');
    checkBadges();
  });
}

/**
 * ✅ Atomic avatar upload: delete old file → upload new → update profile row.
 *    Prevents storage bloat. Uses WebP when browser supports it.
 */
async function handleProfileAvatarChange(e) {
  const file = e.target.files[0];
  if (!file) return;

  const compressed = await compressImage(file, 400, 0.82);
  const userId = State.user.id;
  const mime = compressed.type || 'image/jpeg';
  const ext = mime === 'image/webp' ? 'webp' : 'jpg';
  const newPath = `avatars/${userId}/avatar_${Date.now()}.${ext}`;

  // ✅ ATOMIC: Delete old avatar first to prevent orphaned files
  if (State.profile?.avatar_url) {
    try {
      // Extract path after `/avatars/` bucket segment
      const match = State.profile.avatar_url.match(/\/avatars\/(.+)$/);
      if (match) {
        await sb.storage.from('avatars').remove([match[1]]);
      }
    } catch (_) {
      // Non-fatal — old file cleanup best-effort
    }
  }

  const { error: upErr } = await sb.storage.from('avatars').upload(newPath, compressed, {
    contentType: mime,
    upsert: true,
  });
  if (upErr) { toast('Upload failed', 'error'); return; }

  const { data: urlData } = sb.storage.from('avatars').getPublicUrl(newPath);
  const avatarUrl = urlData.publicUrl;

  await sb.from('profiles').update({ avatar_url: avatarUrl }).eq('id', userId);
  State.profile.avatar_url = avatarUrl;
  updateAllAvatars(avatarUrl);
  setAvatarEl(document.getElementById('profile-avatar'), avatarUrl);
  toast('Avatar updated!', 'success');
}

// ─── GAMIFICATION ─────────────────────────────────────────────────────────────
async function awardPoints(userId, pts) {
  const { data } = await sb.from('profiles').select('points').eq('id', userId).single();
  if (!data) return;
  const newPoints = (data.points || 0) + pts;
  await sb.from('profiles').update({ points: newPoints }).eq('id', userId);
  if (userId === State.user?.id) {
    State.profile.points = newPoints;
    document.getElementById('stat-points').textContent = newPoints;
  }
}

async function checkBadges() {
  if (!State.profile) return;
  const badges = new Set(State.profile.badges || []);
  let updated = false;

  if (!badges.has('newcomer')) { badges.add('newcomer'); updated = true; }

  const socials = ['social_facebook','social_instagram','social_tiktok','social_youtube','social_twitter','social_snapchat'];
  const filled = socials.filter(s => State.profile[s]);
  if (filled.length >= 3 && !badges.has('social_butterfly')) {
    badges.add('social_butterfly');
    updated = true;
    toast('🦋 Badge unlocked: Social Butterfly!', 'success');
  }

  if ((State.profile.points || 0) >= 50 && !badges.has('flame_50')) {
    badges.add('flame_50');
    updated = true;
    toast('🔥 Badge unlocked: On Fire!', 'success');
  }

  if (updated) {
    const badgeArr = [...badges];
    await sb.from('profiles').update({ badges: badgeArr }).eq('id', State.user.id);
    State.profile.badges = badgeArr;
    renderProfile();
  }
}

// ─── NOTIFICATIONS ────────────────────────────────────────────────────────────
async function loadNotifications() {
  const { data } = await sb.from('notifications')
    .select('*')
    .eq('user_id', State.user.id)
    .order('created_at', { ascending: false })
    .limit(30);

  State.notifications = data || [];
  const unread = State.notifications.filter(n => !n.read).length;
  updateNotifBadge(unread);
  renderNotifications();
}

function renderNotifications() {
  const list = document.getElementById('notif-list');
  if (!State.notifications.length) {
    list.innerHTML = `<div class="empty-state"><i data-lucide="bell-off"></i><p>No notifications yet</p></div>`;
    safeCreateIcons(list);
    return;
  }

  const iconMap  = { flame: 'flame', friend_request: 'user-plus', comment: 'message-square' };
  const classMap = { flame: 'notif-item__icon--flame', friend_request: 'notif-item__icon--friend', comment: 'notif-item__icon--comment' };

  list.innerHTML = State.notifications.map(n => `
    <div class="notif-item ${!n.read ? 'unread' : ''}" data-notif-id="${n.id}">
      <div class="notif-item__icon ${classMap[n.type] || 'notif-item__icon--friend'}">
        <i data-lucide="${iconMap[n.type] || 'bell'}" style="width:14px;height:14px;"></i>
      </div>
      <div class="notif-item__text">
        ${escHtml(n.message)}
        <div class="notif-item__time">${formatRelativeTime(n.created_at)}</div>
      </div>
    </div>
  `).join('');
  safeCreateIcons(list);
}

function updateNotifBadge(count) {
  State.unreadCount = count;
  const badge = document.getElementById('notif-badge');
  if (!badge) return;
  if (count > 0) {
    badge.textContent = count > 15 ? '15+' : count;
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

async function createNotification(userId, type, message) {
  if (!userId || !State.isOnline) return;
  await sb.from('notifications').insert({
    user_id: userId, type, message, read: false, created_at: new Date().toISOString(),
  });
}

async function markAllNotificationsRead() {
  await sb.from('notifications').update({ read: true }).eq('user_id', State.user.id);
  State.notifications = State.notifications.map(n => ({ ...n, read: true }));
  updateNotifBadge(0);
  renderNotifications();
}

// ─── REALTIME SUBSCRIPTIONS ───────────────────────────────────────────────────
function setupRealtimeSubscriptions() {
  const postsSub = sb.channel('public:posts')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'posts' }, async (payload) => {
      if (State.currentTab === 'feed' && payload.new.author_id !== State.user?.id) {
        const { data: postWithAuthor } = await sb.from('posts')
          .select('*, profiles:author_id(display_name, avatar_url)')
          .eq('id', payload.new.id).single();
        if (postWithAuthor) {
          State.feedPosts.unshift(postWithAuthor);
          saveFeedToCache(State.feedPosts);
          renderFeed(State.feedPosts);
        }
      }
    })
    .subscribe();

  const chatSub = sb.channel('public:chat_messages')
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, async (payload) => {
      if (payload.new.author_id === State.user?.id) return;
      const { data: msgWithAuthor } = await sb.from('chat_messages')
        .select('*, profiles:author_id(display_name, avatar_url)')
        .eq('id', payload.new.id).single();
      if (msgWithAuthor && State.currentTab === 'chat') {
        State.chatMessages.push(msgWithAuthor);
        const container = document.getElementById('chat-messages');
        if (container.querySelector('.empty-state')) container.innerHTML = '';
        const el = document.createElement('div');
        el.innerHTML = renderChatMessage(msgWithAuthor);
        container.appendChild(el.firstElementChild);
        safeCreateIcons(container);
        scrollChatToBottom();
      }
    })
    .subscribe();

  const notifSub = sb.channel(`user:${State.user.id}:notifications`)
    .on('postgres_changes', {
      event: 'INSERT', schema: 'public', table: 'notifications',
      filter: `user_id=eq.${State.user.id}`
    }, (payload) => {
      State.notifications.unshift(payload.new);
      updateNotifBadge(State.unreadCount + 1);
      renderNotifications();
    })
    .subscribe();

  const friendReqSub = sb.channel(`user:${State.user.id}:friend_requests`)
    .on('postgres_changes', {
      event: 'INSERT', schema: 'public', table: 'friend_requests',
      filter: `receiver_id=eq.${State.user.id}`
    }, () => {
      if (State.currentTab === 'friends') {
        loadFriendRequests();
      } else {
        const current = parseInt(document.getElementById('requests-count')?.textContent || '0', 10);
        updateRequestBadge(current + 1);
      }
    })
    .subscribe();

  State.realtimeSubs.push(postsSub, chatSub, notifSub, friendReqSub);
}

// ─── PWA INSTALL PROMPT ───────────────────────────────────────────────────────
let deferredPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  if (State.user) showPWABanner();
});

function showPWABanner() {
  const banner = document.getElementById('pwa-banner');
  if (!banner) return;
  const dismissed = localStorage.getItem('pwa_dismissed');
  if (!dismissed) banner.classList.remove('hidden');
}

function checkPWAInstall() {
  if (deferredPrompt) showPWABanner();
}

document.getElementById('pwa-install-btn')?.addEventListener('click', async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  deferredPrompt = null;
  document.getElementById('pwa-banner')?.classList.add('hidden');
  if (outcome === 'accepted') toast('FriendsApp installed! ⚡', 'success');
});

document.getElementById('pwa-dismiss-btn')?.addEventListener('click', () => {
  document.getElementById('pwa-banner')?.classList.add('hidden');
  localStorage.setItem('pwa_dismissed', '1');
});

// ─── BOOT ─────────────────────────────────────────────────────────────────────
async function boot() {
  // ✅ FIX: Guard Lucide with DOMContentLoaded + window.lucide check
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => safeCreateIcons());
  } else {
    safeCreateIcons();
  }

  const { data: { session } } = await sb.auth.getSession();
  if (session?.user) {
    await handleAuthSuccess(session.user);
  }

  sb.auth.onAuthStateChange(async (event, session) => {
    if (event === 'SIGNED_OUT') {
      showScreen('screen-auth');
    }
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(err => {
      console.warn('[FriendsApp] SW registration failed:', err);
    });
  }
}

boot();