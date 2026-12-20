// MarkBot dashboard page.
//
// This page decides nothing about who may do what: every request goes to the dashboard service
// with the visitor's Discord login, and the service (and after it the bot) checks that login and
// every value. Changing things here, in the address bar or in the browser's tools only changes
// what this page asks for, never what it is allowed.
//
// Everything that comes from Discord (server, channel and role names) is put on the page as plain
// text with textContent, never as HTML.
(() => {
  'use strict';

  // Never run inside another site's frame: a page that wraps this one could trick a visitor into
  // clicking Save on settings they cannot see properly.
  if (window.top !== window.self) {
    document.body.textContent = 'Open the MarkBot dashboard in its own tab.';
    return;
  }

  const CLIENT_ID = '788825559755915284';
  const API = 'https://markbot-dashboard.markos-thera-business.workers.dev';
  const REDIRECT = location.origin + location.pathname;
  const INVITE =
    'https://discord.com/api/oauth2/authorize?client_id=' + CLIENT_ID + '&permissions=8&scope=applications.commands%20bot';
  const TEXT = [0, 5];
  const VOICE = [2, 13];

  const $ = (id) => document.getElementById(id);
  const views = ['login', 'servers', 'settings'];
  const show = (name) => views.forEach((view) => ($('view-' + view).hidden = view !== name));

  function notice(text, kind) {
    const box = $('notice');
    box.hidden = !text;
    box.textContent = text || '';
    box.className = 'notice' + (kind ? ' ' + kind : '');
  }

  /** Only pictures from Discord's own image server are ever shown. */
  function setImage(img, url) {
    if (typeof url === 'string' && url.startsWith('https://cdn.discordapp.com/')) {
      img.src = url;
      img.hidden = false;
    } else {
      img.removeAttribute('src');
      img.hidden = true;
    }
  }

  // ---- logging in -----------------------------------------------------------------------------

  // Where the login is kept: in this tab only (forgotten when the tab is closed), or, when the
  // visitor ticked "Remember me", in this browser until the login runs out (a week at most).
  // Either way it never leaves this browser except to be checked, and "Log out" removes it.
  const tab = window.sessionStorage;
  const kept = window.localStorage;
  const remembered = () => kept.getItem('mb-remember') === '1';
  let current = null; // the server whose settings are open: { id, features, loaded }
  let opening = 0; // which server was asked for last: an answer for an earlier click is dropped
  const store = {
    getItem: (key) => tab.getItem(key) ?? kept.getItem(key),
    setItem: (key, value) => (key !== 'mb-state' && remembered() ? kept : tab).setItem(key, value),
    removeItem: (key) => {
      tab.removeItem(key);
      kept.removeItem(key);
    },
  };

  function randomText() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function login() {
    // "state" is sent along and has to come back unchanged: a login somebody else started
    // (a link they sent you) is thrown away
    const state = randomText();
    store.setItem('mb-state', state);
    // the choice has to survive the trip to Discord and back
    if ($('remember') && $('remember').checked) kept.setItem('mb-remember', '1');
    else kept.removeItem('mb-remember');
    const url = new URL('https://discord.com/oauth2/authorize');
    url.search = new URLSearchParams({
      client_id: CLIENT_ID,
      response_type: 'token',
      scope: 'identify guilds',
      redirect_uri: REDIRECT,
      state,
    }).toString();
    location.assign(url.toString());
  }

  function logout(message) {
    store.removeItem('mb-token');
    store.removeItem('mb-until');
    kept.removeItem('mb-remember');
    if ($('remember')) $('remember').checked = false;
    $('who').hidden = true;
    current = null;
    opening++; // answers still on their way are for nobody now
    show('login');
    notice(message || '', message ? 'bad' : '');
  }

  /** Picks the login out of the address after Discord sent the visitor back, and cleans the address. */
  function readLogin() {
    if (!location.hash || location.hash.length < 2) return;
    const params = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname); // the login never stays in the address bar
    const expected = store.getItem('mb-state');
    store.removeItem('mb-state');
    if (params.get('error')) return notice('The Discord login was cancelled.', 'bad');
    const token = params.get('access_token');
    if (!token) return;
    if (!expected || params.get('state') !== expected)
      return notice('That login did not start on this page, so I ignored it. Log in again.', 'bad');
    if (!/^[A-Za-z0-9._-]{20,120}$/.test(token)) return;
    const seconds = Math.min(Number(params.get('expires_in')) || 3600, 604800);
    store.setItem('mb-token', token);
    store.setItem('mb-until', String(Date.now() + seconds * 1000));
  }

  function token() {
    const until = Number(store.getItem('mb-until')) || 0;
    if (until < Date.now()) return null;
    return store.getItem('mb-token');
  }

  async function api(path, body) {
    const login = token();
    if (!login) {
      logout();
      throw new Error('logged-out');
    }
    let response;
    try {
      response = await fetch(API + path, {
        method: body ? 'POST' : 'GET',
        headers: body
          ? { Authorization: 'Bearer ' + login, 'Content-Type': 'application/json' }
          : { Authorization: 'Bearer ' + login },
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
    } catch {
      throw new Error('I could not reach the dashboard service. Check your connection and try again.');
    }
    let data = {};
    try {
      data = await response.json();
    } catch {
      // not JSON: treated as an error below
    }
    if (response.status === 401) {
      logout('Your Discord login ran out. Log in again.');
      throw new Error('logged-out');
    }
    if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Something went wrong. Try again.');
    return data;
  }

  // ---- the list of servers --------------------------------------------------------------------

  async function showServers() {
    notice('');
    show('servers');
    const list = $('servers');
    list.replaceChildren();
    $('servers-note').textContent = 'Loading your servers…';
    let data;
    try {
      data = await api('/api/guilds');
    } catch (error) {
      if (error.message !== 'logged-out') notice(error.message, 'bad');
      $('servers-note').textContent = '';
      return;
    }

    $('who').hidden = false;
    $('who-name').textContent = data.user.name;
    setImage(
      $('who-avatar'),
      /^[a-z0-9_]{6,64}$/i.test(String(data.user.avatar)) && /^\d{5,25}$/.test(String(data.user.id))
        ? 'https://cdn.discordapp.com/avatars/' + data.user.id + '/' + data.user.avatar + '.png?size=64'
        : null,
    );

    for (const guild of data.guilds) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'server';
      if (typeof guild.icon === 'string' && guild.icon.startsWith('https://cdn.discordapp.com/')) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = guild.icon;
        button.append(img);
      } else {
        const initials = document.createElement('span');
        initials.className = 'initials';
        initials.textContent = String(guild.name).trim().slice(0, 1).toUpperCase() || '?';
        button.append(initials);
      }
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = guild.name;
      button.append(name);
      button.addEventListener('click', () => showSettings(guild.id));
      list.append(button);
    }

    const note = $('servers-note');
    note.replaceChildren();
    note.append(
      data.guilds.length
        ? 'Only servers where you have Manage Server and MarkBot is a member are listed. '
        : 'MarkBot is not in any server where you have Manage Server (or it has been offline since it joined). ',
    );
    const invite = document.createElement('a');
    invite.href = INVITE;
    invite.rel = 'noopener noreferrer';
    invite.target = '_blank';
    invite.textContent = 'Add MarkBot to a server';
    note.append(invite);
  }

  // ---- one server's settings ------------------------------------------------------------------

  // (current is declared near the top: logging out clears it)

  function option(value, label, { disabled = false } = {}) {
    const element = document.createElement('option');
    element.value = value;
    element.textContent = label;
    element.disabled = disabled;
    return element;
  }

  /**
   * Fills a drop-down.
   * @param {Array<[string, string]>} first fixed choices such as ["", "Off"]
   * @param {Array<{id: string, label: string, disabled?: boolean}>} items
   * @param {string} selected the value to select; if it is none of the choices (a private channel
   *   this visitor may not see), it is kept as an extra choice so that saving does not change it
   */
  function fill(select, first, items, selected, hiddenLabel) {
    select.replaceChildren();
    for (const [value, label] of first) select.append(option(value, label));
    for (const item of items) select.append(option(item.id, item.label, { disabled: item.disabled }));
    const wanted = selected === null || selected === undefined ? '' : String(selected);
    if (![...select.options].some((entry) => entry.value === wanted)) select.append(option(wanted, hiddenLabel));
    select.value = wanted;
  }

  async function showSettings(id) {
    notice('');
    const mine = ++opening;
    let data;
    try {
      data = await api('/api/guild/' + encodeURIComponent(id));
    } catch (error) {
      if (error.message !== 'logged-out') notice(error.message, 'bad');
      return;
    }
    // the visitor was logged out, or clicked something else, while this was on its way
    if (!token() || mine !== opening) return;
    const { guild } = data;
    const settings = guild.settings || {};
    current = { id: guild.id, features: data.features || [] };

    $('server-name').textContent = guild.name;
    setImage($('server-icon'), guild.icon);

    const channels = (types, mark) =>
      guild.channels
        .filter((channel) => types.includes(channel.type))
        .map((channel) => ({ id: channel.id, label: mark + ' ' + channel.name }));
    const roles = (needAssignable) =>
      guild.roles.map((role) => ({
        id: role.id,
        label: '@' + role.name + (needAssignable && !role.assignable ? ' (above my role)' : ''),
        disabled: needAssignable && !role.assignable,
      }));
    const PRIVATE = 'A private channel (kept as it is)';

    fill($('welcomeChannel'), [['', 'Off: no welcome cards']], channels(TEXT, '#'), settings.welcomeChannel, PRIVATE);
    fill(
      $('goodbyeChannel'),
      [
        ['', 'The same channel as the welcome cards'],
        ['off', 'Off: no goodbye cards'],
      ],
      channels(TEXT, '#'),
      settings.goodbyeChannel,
      PRIVATE,
    );
    fill($('musicChannel'), [['', 'Any voice channel']], channels(VOICE, '🔊'), settings.musicChannel, PRIVATE);
    fill($('autorole'), [['', 'None']], roles(true), settings.autorole, 'A role that no longer exists');
    fill($('djRole'), [['', 'None']], roles(false), settings.djRole, 'A role that no longer exists');
    $('welcomeText').value = settings.welcomeText || '';
    $('goodbyeText').value = settings.goodbyeText || '';
    $('djOnly').checked = Boolean(settings.djOnly);
    $('autoplay').checked = Boolean(settings.autoplay);

    const off = Array.isArray(settings.featuresOff) ? settings.featuresOff : [];
    const box = $('features');
    box.replaceChildren();
    for (const feature of current.features) {
      const label = document.createElement('label');
      label.className = 'check';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.feature = feature.id;
      input.checked = !off.includes(feature.id);
      const text = document.createElement('span');
      text.textContent = (feature.emoji ? feature.emoji + ' ' : '') + feature.label;
      const about = document.createElement('span');
      about.className = 'about';
      about.textContent = feature.about || '';
      text.append(about);
      label.append(input, text);
      box.append(label);
    }

    current.loaded = read();
    setStatus(data.waiting ? 'Earlier changes are still waiting for the bot.' : '');
    $('save').disabled = true;
    show('settings');
    window.scrollTo(0, 0);
  }

  /** The form as it stands, in the shape the service expects. */
  function read() {
    const pick = (id) => $(id).value || null;
    return {
      welcomeChannel: pick('welcomeChannel'),
      goodbyeChannel: pick('goodbyeChannel'),
      musicChannel: pick('musicChannel'),
      autorole: pick('autorole'),
      djRole: pick('djRole'),
      welcomeText: $('welcomeText').value.trim() || null,
      goodbyeText: $('goodbyeText').value.trim() || null,
      djOnly: $('djOnly').checked,
      autoplay: $('autoplay').checked,
      featuresOff: [...$('features').querySelectorAll('input')]
        .filter((input) => !input.checked)
        .map((input) => input.dataset.feature),
    };
  }

  /** Only what differs from what was loaded is sent. */
  function changes() {
    const now = read();
    const changed = {};
    for (const key of Object.keys(now)) {
      if (JSON.stringify(now[key]) !== JSON.stringify(current.loaded[key])) changed[key] = now[key];
    }
    return changed;
  }

  function setStatus(text, kind) {
    const status = $('status');
    status.textContent = text || '';
    status.className = kind || '';
  }

  async function save(event) {
    event.preventDefault();
    if (!current) return;
    const changed = changes();
    if (!Object.keys(changed).length) return;
    $('save').disabled = true;
    setStatus('Saving…');
    const id = current.id;
    try {
      await api('/api/guild/' + encodeURIComponent(id), { changes: changed });
    } catch (error) {
      if (error.message !== 'logged-out') setStatus(error.message, 'bad');
      $('save').disabled = false;
      return;
    }
    current.loaded = read();
    setStatus('Saved. Waiting for the bot to apply it…');

    // the bot picks changes up every few seconds: wait for it, for up to a minute
    for (let attempt = 0; attempt < 12; attempt++) {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      if (!current || current.id !== id) return; // the visitor moved on
      try {
        const data = await api('/api/guild/' + encodeURIComponent(id));
        if (!data.waiting) return setStatus('Saved and applied ✓', 'good');
      } catch {
        return;
      }
    }
    setStatus('Saved. The bot seems to be offline right now; it will apply this when it is back.');
  }

  // ---- start ----------------------------------------------------------------------------------

  $('login').addEventListener('click', login);
  $('logout').addEventListener('click', () => logout());
  $('back').addEventListener('click', () => {
    current = null;
    opening++;
    showServers();
  });
  $('form').addEventListener('submit', save);
  $('form').addEventListener('input', () => {
    if (!current || !current.loaded) return;
    const dirty = Object.keys(changes()).length > 0;
    $('save').disabled = !dirty;
    if (dirty) setStatus('You have unsaved changes.');
  });

  // (a browser may still hold the page from before this box existed)
  if ($('remember')) $('remember').checked = remembered();
  readLogin();
  if (token()) showServers();
  else show('login');
})();
